//! PTY sessions: spawn the user's shell in a real pseudo-terminal, stream
//! its output, write keystrokes, resize, kill. Replaces the v0.3.9
//! `pty_bridge.py` + `term:*` IPC handlers in `main.js` (no Python needed).
//!
//! Threads per session (all plain std threads; the PTY API is blocking):
//! - reader: blocking 64 KiB reads from the PTY master, OSC 133 parsing on
//!   the raw bytes, pushes into a bounded channel (natural backpressure).
//! - coalescer: batches output into frames (flush after [`BATCH_WINDOW`] or
//!   at [`MAX_BATCH`] bytes), keeps data/OSC ordering, calls the sink,
//!   reports exit after the last byte.
//!
//! Optional ack-based flow control: when enabled, the reader stops reading
//! once more than [`HIGH_WATERMARK`] bytes were delivered but not yet acked
//! by the UI ([`PtyManager::ack`]), so a `cat hugefile` can't flood the
//! webview; the kernel PTY buffer then blocks the producer.

use crate::osc133::{Osc133Parser, OscEvent};
use crate::shell_integration;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Session id. v0.3.9 used string ids ("1", "2", ...); the UI keeps numbers.
pub type SessionId = u32;

/// Output coalescing window: bytes arriving within it go out as one frame.
pub const BATCH_WINDOW: Duration = Duration::from_millis(4);
/// Flush a frame early once it reaches this many bytes.
pub const MAX_BATCH: usize = 256 * 1024;
/// Flow control: pause reading above this many unacked bytes...
pub const HIGH_WATERMARK: usize = 1024 * 1024;
/// ...and resume below this.
pub const LOW_WATERMARK: usize = 256 * 1024;
const READ_BUF: usize = 64 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    #[error("no terminal session {0}")]
    NotFound(SessionId),
    #[error("could not start the terminal: {0}")]
    Spawn(String),
    #[error("terminal I/O error: {0}")]
    Io(String),
}

/// Receives one session's output. Called from the session's coalescer
/// thread, in stream order: `data`/`osc` interleaved exactly as they occur
/// in the byte stream (a marker is delivered after the bytes before it and
/// before the bytes after it; v0.3.9 only guaranteed "after its chunk"),
/// then `exit` once.
pub trait SessionSink: Send + 'static {
    fn data(&mut self, data: Vec<u8>);
    fn osc(&mut self, event: OscEvent);
    fn exit(&mut self, code: Option<i32>);
}

/// Options for [`PtyManager::spawn`] (v0.3.9 `term:create` opts + settings).
#[derive(Debug, Clone)]
pub struct SpawnOptions {
    pub cols: u16,
    pub rows: u16,
    /// Starting directory; falls back to $HOME when missing or gone.
    pub cwd: Option<PathBuf>,
    /// Shell a restored tab had; used only if the file still exists.
    pub shell: Option<String>,
    /// `settings.shell` (empty = use $SHELL, then /bin/bash).
    pub default_shell: Option<String>,
    /// Directory with the shell-integration scripts; `None` = integration off.
    pub integration_dir: Option<PathBuf>,
    /// Enable ack-based flow control (the UI must call `ack`).
    pub flow_control: bool,
    /// Extra environment variables.
    pub env: Vec<(String, String)>,
}

impl Default for SpawnOptions {
    fn default() -> Self {
        Self { cols: 80, rows: 24, cwd: None, shell: None, default_shell: None, integration_dir: None, flow_control: false, env: vec![] }
    }
}

/// Result of a spawn (v0.3.9 returned `{ id, shell }`).
#[derive(Debug, Clone, serde::Serialize)]
pub struct SpawnResult {
    pub id: SessionId,
    pub shell: String,
    pub pid: Option<u32>,
    pub integrated: bool,
}

struct Flow {
    enabled: bool,
    unacked: Mutex<usize>,
    cv: Condvar,
    closed: AtomicBool,
}

impl Flow {
    fn wait_for_room(&self) {
        if !self.enabled { return; }
        let mut u = self.unacked.lock().unwrap();
        if *u <= HIGH_WATERMARK { return; }
        while *u > LOW_WATERMARK && !self.closed.load(Ordering::Relaxed) {
            u = self.cv.wait_timeout(u, Duration::from_millis(100)).unwrap().0;
        }
    }
    fn delivered(&self, n: usize) {
        if self.enabled { *self.unacked.lock().unwrap() += n; }
    }
    fn ack(&self, n: usize) {
        let mut u = self.unacked.lock().unwrap();
        *u = u.saturating_sub(n);
        self.cv.notify_all();
    }
    fn close(&self) {
        self.closed.store(true, Ordering::Relaxed);
        self.cv.notify_all();
    }
}

struct Session {
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
    flow: Arc<Flow>,
}

type Sessions = Arc<Mutex<HashMap<SessionId, Arc<Session>>>>;

/// Owns all live PTY sessions. Cheap to share behind an `Arc`.
#[derive(Default)]
pub struct PtyManager {
    next: AtomicU32,
    sessions: Sessions,
}

enum Msg {
    Data(Vec<u8>),
    Osc(OscEvent),
    Eof(Option<i32>),
}

/// Shell resolution, same order as v0.3.9: restored tab shell (if it still
/// exists) -> settings.shell -> $SHELL -> /bin/bash.
fn is_executable_file(p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else { return false };
    if !meta.is_file() { return false; }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        (meta.permissions().mode() & 0o111) != 0
    }
    #[cfg(not(unix))]
    { true }
}

pub fn resolve_shell(requested: Option<&str>, configured: Option<&str>) -> String {
    if let Some(s) = requested.filter(|s| !s.trim().is_empty()) {
        if is_executable_file(Path::new(s)) { return s.to_string(); }
    }
    if let Some(s) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        return s.to_string();
    }
    std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/bash".into())
}

/// The environment for the shell: the app's env minus build-tool noise
/// (npm_*, INIT_CWD, NODE, ELECTRON_*), plus TERM/COLORTERM.
pub fn shell_env() -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = std::env::vars()
        .filter(|(k, _)| {
            !(k.to_ascii_lowercase().starts_with("npm_") || k == "INIT_CWD" || k == "NODE" || k.starts_with("ELECTRON_"))
        })
        .collect();
    env.retain(|(k, _)| k != "TERM" && k != "COLORTERM");
    env.push(("TERM".into(), "xterm-256color".into()));
    env.push(("COLORTERM".into(), "truecolor".into()));
    env
}

impl PtyManager {
    pub fn new() -> Self { Self::default() }

    /// Spawn a shell in a new PTY. Output goes to `sink` on a background thread.
    pub fn spawn(&self, opts: SpawnOptions, sink: Box<dyn SessionSink>) -> Result<SpawnResult, PtyError> {
        #[cfg(windows)]
        { let _ = (&opts, &sink); return Err(PtyError::Spawn("The built-in terminal needs Linux or macOS.".into())); }

        let shell = resolve_shell(opts.shell.as_deref(), opts.default_shell.as_deref());
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
        let cwd = opts.cwd.clone().filter(|d| d.is_dir()).unwrap_or(home);
        let launch = shell_integration::launch(&shell, opts.integration_dir.as_deref());

        let size = PtySize { rows: opts.rows.max(1), cols: opts.cols.max(1), pixel_width: 0, pixel_height: 0 };
        let pair = native_pty_system().openpty(size).map_err(|e| PtyError::Spawn(e.to_string()))?;

        let mut env = shell_env();
        if launch.integrated {
            env.push(("PORTAL_SHELL_INTEGRATION".into(), "1".into()));
            if let Some(d) = &opts.integration_dir { env.push(("PORTAL_INTEGRATION_DIR".into(), d.to_string_lossy().into_owned())); }
        }
        env.extend(launch.env.iter().cloned());
        env.extend(opts.env.iter().cloned());

        let build = |argv: &[String]| {
            let mut cmd = CommandBuilder::new(&argv[0]);
            cmd.args(&argv[1..]);
            cmd.cwd(&cwd);
            cmd.env_clear();
            for (k, v) in &env { cmd.env(k, v); }
            cmd
        };
        // Like the bridge: if the shell can't exec, fall back to /bin/sh -i.
        let child = match pair.slave.spawn_command(build(&launch.argv)) {
            Ok(c) => c,
            Err(_) => pair
                .slave
                .spawn_command(build(&["/bin/sh".to_string(), "-i".to_string()]))
                .map_err(|e| PtyError::Spawn(e.to_string()))?,
        };
        drop(pair.slave); // so the master sees EOF when the shell exits

        let reader = pair.master.try_clone_reader().map_err(|e| PtyError::Spawn(e.to_string()))?;
        let writer = pair.master.take_writer().map_err(|e| PtyError::Spawn(e.to_string()))?;
        let killer = child.clone_killer();
        let pid = child.process_id();
        let flow = Arc::new(Flow { enabled: opts.flow_control, unacked: Mutex::new(0), cv: Condvar::new(), closed: AtomicBool::new(false) });

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let session = Arc::new(Session {
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            killer: Mutex::new(killer),
            pid,
            flow: flow.clone(),
        });
        self.sessions.lock().unwrap().insert(id, session);

        let (tx, rx) = sync_channel::<Msg>(64);
        let zdot = launch.zdotdir; // kept alive by the reader thread until the shell exits
        let reader_flow = flow.clone();
        let mut child = child;
        thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || {
                let _zdot = zdot;
                let mut reader = reader;
                let mut parser = Osc133Parser::new();
                let mut buf = vec![0u8; READ_BUF];
                loop {
                    reader_flow.wait_for_room();
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let chunk = &buf[..n];
                            // Split the bytes at marker boundaries so each
                            // marker lands exactly between the bytes around it.
                            let mut prev = 0;
                            let mut ok = true;
                            for (off, ev) in parser.feed_with_offsets(chunk) {
                                if off > prev { ok &= tx.send(Msg::Data(chunk[prev..off].to_vec())).is_ok(); prev = off; }
                                ok &= tx.send(Msg::Osc(ev)).is_ok();
                            }
                            if prev < n { ok &= tx.send(Msg::Data(chunk[prev..].to_vec())).is_ok(); }
                            if !ok { break; }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break, // EIO on Linux once the shell is gone
                    }
                }
                let code = child.wait().ok().map(|s| s.exit_code() as i32);
                let _ = tx.send(Msg::Eof(code));
            })
            .map_err(|e| PtyError::Spawn(e.to_string()))?;

        let sessions = self.sessions.clone();
        thread::Builder::new()
            .name(format!("pty-out-{id}"))
            .spawn(move || coalesce(id, rx, sink, flow, sessions))
            .map_err(|e| PtyError::Spawn(e.to_string()))?;

        Ok(SpawnResult { id, shell, pid, integrated: launch.integrated })
    }

    fn get(&self, id: SessionId) -> Result<Arc<Session>, PtyError> {
        self.sessions.lock().unwrap().get(&id).cloned().ok_or(PtyError::NotFound(id))
    }

    /// Write keystrokes / pasted text to the shell.
    pub fn write(&self, id: SessionId, data: &[u8]) -> Result<(), PtyError> {
        let s = self.get(id)?;
        let mut w = s.writer.lock().unwrap();
        w.write_all(data).and_then(|_| w.flush()).map_err(|e| PtyError::Io(e.to_string()))
    }

    /// Resize the PTY (TIOCSWINSZ; the shell gets SIGWINCH).
    pub fn resize(&self, id: SessionId, cols: u16, rows: u16) -> Result<(), PtyError> {
        let s = self.get(id)?;
        let size = PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 };
        let r = s.master.lock().unwrap().resize(size);
        r.map_err(|e| PtyError::Io(e.to_string()))
    }

    /// Current PTY size as (cols, rows).
    pub fn size(&self, id: SessionId) -> Result<(u16, u16), PtyError> {
        let s = self.get(id)?;
        let r = s.master.lock().unwrap().get_size();
        r.map(|sz| (sz.cols, sz.rows)).map_err(|e| PtyError::Io(e.to_string()))
    }

    /// Acknowledge `bytes` of output as rendered (flow control).
    pub fn ack(&self, id: SessionId, bytes: usize) -> Result<(), PtyError> {
        self.get(id)?.flow.ack(bytes);
        Ok(())
    }

    /// Hang up the shell (SIGHUP, like closing a terminal window). The exit
    /// is reported through the sink once the PTY drains. A shell that
    /// ignores SIGHUP is SIGKILLed after 2 s.
    pub fn kill(&self, id: SessionId) -> Result<(), PtyError> {
        let s = self.get(id)?;
        s.flow.close();
        #[cfg(unix)]
        if let Some(pid) = s.pid {
            unsafe { libc::kill(pid as i32, libc::SIGHUP); }
            let sessions = self.sessions.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_secs(2));
                if sessions.lock().unwrap().contains_key(&id) {
                    unsafe { libc::kill(pid as i32, libc::SIGKILL); }
                }
            });
            return Ok(());
        }
        let _ = s.killer.lock().unwrap().kill();
        Ok(())
    }

    /// Kill every session (app quit).
    pub fn kill_all(&self) {
        let ids: Vec<SessionId> = self.sessions.lock().unwrap().keys().copied().collect();
        for id in ids { let _ = self.kill(id); }
    }

    /// Live session ids, ascending.
    pub fn list(&self) -> Vec<SessionId> {
        let mut v: Vec<_> = self.sessions.lock().unwrap().keys().copied().collect();
        v.sort_unstable();
        v
    }

    pub fn pid(&self, id: SessionId) -> Result<Option<u32>, PtyError> { Ok(self.get(id)?.pid) }
}

fn coalesce(id: SessionId, rx: Receiver<Msg>, mut sink: Box<dyn SessionSink>, flow: Arc<Flow>, sessions: Sessions) {
    let mut buf: Vec<u8> = Vec::with_capacity(READ_BUF);
    let mut deadline: Option<Instant> = None;
    let flush = |buf: &mut Vec<u8>, sink: &mut Box<dyn SessionSink>| {
        if buf.is_empty() { return; }
        let out = std::mem::replace(buf, Vec::with_capacity(READ_BUF));
        flow.delivered(out.len());
        sink.data(out);
    };
    let mut exit_code = None;
    loop {
        let msg = match deadline {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(d) => rx.recv_timeout(d.saturating_duration_since(Instant::now())),
        };
        match msg {
            Ok(Msg::Data(d)) => {
                buf.extend_from_slice(&d);
                if deadline.is_none() { deadline = Some(Instant::now() + BATCH_WINDOW); }
                if buf.len() >= MAX_BATCH { flush(&mut buf, &mut sink); deadline = None; }
            }
            Ok(Msg::Osc(ev)) => {
                flush(&mut buf, &mut sink);
                deadline = None;
                sink.osc(ev);
            }
            Ok(Msg::Eof(code)) => { exit_code = code; break; }
            Err(RecvTimeoutError::Timeout) => { flush(&mut buf, &mut sink); deadline = None; }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    flush(&mut buf, &mut sink);
    sessions.lock().unwrap().remove(&id);
    flow.close();
    sink.exit(exit_code);
}
