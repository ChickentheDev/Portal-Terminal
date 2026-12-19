//! First-run local-AI setup (Sam, 2026-12-19): detect Ollama + the Hermes
//! model, and — only after the user clicks Install in the setup overlay —
//! install Ollama from the official source, start it, and pull the model
//! with streamed progress. No silent sudo: macOS installs into
//! ~/Applications (no admin), Linux goes through pkexec's graphical prompt
//! or fails with instructions.
//!
//! HTTP is hand-rolled over TcpStream (the Ollama API is plain HTTP on
//! localhost) so this adds no dependencies. Downloads use the system curl.

use serde::Serialize;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

use crate::AppState;

const MAC_ZIP_URL: &str = "https://ollama.com/download/Ollama-darwin.zip";
const LINUX_INSTALL_URL: &str = "https://ollama.com/install.sh";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub platform: &'static str,
    pub binary_path: Option<String>,
    pub binary_present: bool,
    pub running: bool,
    pub version: Option<String>,
    pub model: String,
    pub model_present: bool,
    pub models: Vec<String>,
    /// Host from settings points at this machine (install only makes sense then).
    pub local_host: bool,
    /// Overlay should show: local host and (no binary or model missing).
    pub needs_setup: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SetupEvent {
    #[serde(rename_all = "camelCase")]
    Step {
        step: &'static str,
        label: String,
        /// Overall 0..100 across install/start/pull.
        percent: f64,
        completed_bytes: Option<u64>,
        total_bytes: Option<u64>,
        message: Option<String>,
    },
    Done,
    #[serde(rename_all = "camelCase")]
    Error { message: String },
    Cancelled,
}

fn emit(on: &Channel<SetupEvent>, step: &'static str, label: impl Into<String>, percent: f64,
        completed: Option<u64>, total: Option<u64>, message: Option<String>) {
    let _ = on.send(SetupEvent::Step {
        step, label: label.into(), percent: percent.clamp(0.0, 100.0),
        completed_bytes: completed, total_bytes: total, message,
    });
}

// ---------------------------------------------------------------- host parse

/// (host, port, is_local) from a settings host string like
/// "http://127.0.0.1:11434", "192.168.1.10", "localhost:11434".
pub fn parse_host(raw: &str) -> (String, u16, bool) {
    let s = raw.trim().trim_end_matches('/');
    let s = s.strip_prefix("http://").or_else(|| s.strip_prefix("https://")).unwrap_or(s);
    let s = s.split('/').next().unwrap_or(s);
    let (host, port) = match s.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty() => {
            (h.to_string(), p.parse().unwrap_or(11434))
        }
        _ => (s.to_string(), 11434),
    };
    let host = if host.is_empty() { "127.0.0.1".into() } else { host };
    let local = matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1" | "0.0.0.0");
    (host, port, local)
}

// ---------------------------------------------------------------- tiny HTTP

pub(crate) fn http_request(host: &str, port: u16, method: &str, path: &str, body: Option<&str>,
                timeout: Duration) -> std::io::Result<TcpStream> {
    let addr = format!("{host}:{port}");
    let sock: std::net::SocketAddr = addr.parse()
        .or_else(|_| std::net::ToSocketAddrs::to_socket_addrs(&addr.as_str())
            .and_then(|mut i| i.next().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "dns"))))?;
    let mut stream = TcpStream::connect_timeout(&sock, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    let body = body.unwrap_or("");
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(req.as_bytes())?;
    Ok(stream)
}

/// Read status line + headers; returns (status, chunked, content_length).
pub(crate) fn read_headers(reader: &mut BufReader<TcpStream>) -> std::io::Result<(u16, bool, Option<u64>)> {
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let status: u16 = line.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let (mut chunked, mut len) = (false, None);
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" { break; }
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("transfer-encoding:") && lower.contains("chunked") { chunked = true; }
        if let Some(v) = lower.strip_prefix("content-length:") { len = v.trim().parse().ok(); }
    }
    Ok((status, chunked, len))
}

fn http_get_json(host: &str, port: u16, path: &str) -> Option<serde_json::Value> {
    let stream = http_request(host, port, "GET", path, None, Duration::from_millis(1500)).ok()?;
    let mut reader = BufReader::new(stream);
    let (status, chunked, len) = read_headers(&mut reader).ok()?;
    if status != 200 { return None; }
    let mut body = Vec::new();
    if chunked {
        read_chunked(&mut reader, &mut |bytes| body.extend_from_slice(bytes)).ok()?;
    } else if let Some(n) = len {
        reader.take(n).read_to_end(&mut body).ok()?;
    } else {
        reader.read_to_end(&mut body).ok()?;
    }
    serde_json::from_slice(&body).ok()
}

/// Decode HTTP chunked transfer encoding, feeding payload bytes to `sink`.
pub(crate) fn read_chunked(reader: &mut BufReader<TcpStream>, sink: &mut dyn FnMut(&[u8])) -> std::io::Result<()> {
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 { return Ok(()); }
        let size = usize::from_str_radix(line.trim().split(';').next().unwrap_or("0"), 16).unwrap_or(0);
        if size == 0 {
            // trailers until blank line
            loop {
                line.clear();
                if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" { break; }
            }
            return Ok(());
        }
        let mut remaining = size;
        let mut buf = [0u8; 16384];
        while remaining > 0 {
            let take = remaining.min(buf.len());
            let n = reader.read(&mut buf[..take])?;
            if n == 0 { return Ok(()); }
            sink(&buf[..n]);
            remaining -= n;
        }
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
}

// ---------------------------------------------------------------- detection

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
}

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    { p.is_file() }
}

pub fn find_binary() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![];
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|d| d.join("ollama")));
    }
    let h = home();
    candidates.extend([
        PathBuf::from("/Applications/Ollama.app/Contents/Resources/ollama"),
        h.join("Applications/Ollama.app/Contents/Resources/ollama"),
        PathBuf::from("/usr/local/bin/ollama"),
        PathBuf::from("/opt/homebrew/bin/ollama"),
        PathBuf::from("/usr/bin/ollama"),
        h.join(".local/bin/ollama"),
    ]);
    candidates.into_iter().find(|p| is_executable(p))
}

fn model_matches(models: &[String], want: &str) -> bool {
    let want_base = want.split(':').next().unwrap_or(want);
    models.iter().any(|m| m == want || (!want.contains(':') && m.split(':').next() == Some(want_base)))
}

pub fn status(host_raw: &str, model: &str) -> OllamaStatus {
    let (host, port, local) = parse_host(host_raw);
    let binary = find_binary();
    let tags = http_get_json(&host, port, "/api/tags");
    let running = tags.is_some();
    let models: Vec<String> = tags.as_ref()
        .and_then(|v| v.get("models")).and_then(|m| m.as_array())
        .map(|a| a.iter().filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(str::to_string)).collect())
        .unwrap_or_default();
    let version = if running {
        http_get_json(&host, port, "/api/version")
            .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(str::to_string))
    } else { None };
    let model_present = model_matches(&models, model);
    OllamaStatus {
        platform: std::env::consts::OS,
        binary_present: binary.is_some() || running,
        binary_path: binary.map(|p| p.to_string_lossy().into_owned()),
        running,
        version,
        model: model.to_string(),
        model_present,
        models,
        local_host: local,
        needs_setup: local && (!running && binary_is_missing() || !model_present),
    }
}

fn binary_is_missing() -> bool { find_binary().is_none() }

// ---------------------------------------------------------------- start

fn start_ollama() -> Result<(), String> {
    // macOS app bundle first: launching the app also gives the menu-bar
    // helper + auto-update Ollama users expect.
    if cfg!(target_os = "macos") {
        for app in [PathBuf::from("/Applications/Ollama.app"), home().join("Applications/Ollama.app")] {
            if app.is_dir() {
                let ok = Command::new("open").arg(&app).status().map(|s| s.success()).unwrap_or(false);
                if ok { return Ok(()); }
            }
        }
    }
    let bin = find_binary().ok_or("Ollama binary not found")?;
    Command::new(&bin)
        .arg("serve")
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("could not start Ollama: {e}"))
}

fn wait_running(host: &str, port: u16, cancel: &AtomicBool, secs: u64) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < deadline {
        if cancel.load(Ordering::Relaxed) { return Err("cancelled".into()); }
        if http_get_json(host, port, "/api/version").is_some() { return Ok(()); }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err("Ollama did not answer on localhost within 60s. Open the Ollama app once, then retry.".into())
}

// ---------------------------------------------------------------- install

fn temp_path(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("portal-{name}-{}", std::process::id()))
}

/// curl download with byte progress (polls the output file). Returns total
/// size when the server reported one.
fn download(url: &str, dest: &Path, cancel: &AtomicBool,
            on_progress: &mut dyn FnMut(u64, Option<u64>)) -> Result<(), String> {
    let total = Command::new("curl")
        .args(["-fsIL", url])
        .output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout).lines().rev()
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:")
                    .and_then(|v| v.trim().parse::<u64>().ok()))
        });
    let mut child: Child = Command::new("curl")
        .args(["-fL", "--retry", "2", "-o"])
        .arg(dest).arg(url)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not run curl: {e}"))?;
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("cancelled".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let size = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
                on_progress(size, total);
                if status.success() { return Ok(()); }
                let mut err = String::new();
                if let Some(mut s) = child.stderr.take() { let _ = s.read_to_string(&mut err); }
                return Err(format!("download failed ({status}): {}", err.trim()));
            }
            Ok(None) => {
                let size = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
                on_progress(size, total);
                std::thread::sleep(Duration::from_millis(250));
            }
            Err(e) => return Err(format!("download failed: {e}")),
        }
    }
}

fn run_checked(cmd: &mut Command, what: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|e| format!("{what}: {e}"))?;
    if out.status.success() { Ok(()) } else {
        Err(format!("{what} failed: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

fn install_macos(on: &Channel<SetupEvent>, cancel: &AtomicBool) -> Result<(), String> {
    let zip = temp_path("ollama.zip");
    let mut last = 0u64;
    download(MAC_ZIP_URL, &zip, cancel, &mut |done, total| {
        if done != last {
            last = done;
            let frac = total.filter(|t| *t > 0).map(|t| done as f64 / t as f64).unwrap_or(0.0);
            emit(on, "install", "Installing Ollama", 2.0 + frac * 16.0, Some(done), total,
                 Some("Downloading from ollama.com".into()));
        }
    })?;
    emit(on, "install", "Installing Ollama", 19.0, None, None, Some("Unpacking into ~/Applications".into()));
    let apps = home().join("Applications");
    std::fs::create_dir_all(&apps).map_err(|e| e.to_string())?;
    // Replace a previous copy we installed; never touch /Applications.
    let existing = apps.join("Ollama.app");
    if existing.is_dir() { let _ = std::fs::remove_dir_all(&existing); }
    run_checked(Command::new("ditto").args(["-x", "-k"]).arg(&zip).arg(&apps), "unpack Ollama")?;
    let _ = std::fs::remove_file(&zip);
    if !existing.is_dir() { return Err("Ollama.app was not in the downloaded archive".into()); }
    // The user clicked Install in Portal Terminal; clear quarantine so the
    // app we just fetched for them opens without a Gatekeeper detour.
    let _ = Command::new("xattr").args(["-dr", "com.apple.quarantine"]).arg(&existing).status();
    Ok(())
}

fn install_linux(on: &Channel<SetupEvent>, cancel: &AtomicBool) -> Result<(), String> {
    let script = temp_path("ollama-install.sh");
    download(LINUX_INSTALL_URL, &script, cancel, &mut |done, total| {
        emit(on, "install", "Installing Ollama", 4.0, Some(done), total,
             Some("Downloading the official install script".into()));
    })?;
    emit(on, "install", "Installing Ollama", 8.0, None, None,
         Some("Running Ollama's install script — approve the system prompt".into()));
    // Official script needs root (installs to /usr/local + a systemd unit).
    // pkexec shows the OS password prompt; we never run silent sudo.
    let mut cmd = if find_in_path("pkexec") {
        let mut c = Command::new("pkexec");
        c.arg("sh").arg(&script);
        c
    } else {
        return Err("pkexec is not available, so Portal Terminal cannot ask for admin rights. \
                    Run this in a terminal, then retry: curl -fsSL https://ollama.com/install.sh | sh".into());
    };
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("could not run installer: {e}"))?;
    // Indeterminate progress while the script runs (it downloads ~1GB).
    let mut pct = 8.0f64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("cancelled".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let _ = std::fs::remove_file(&script);
                if status.success() { return Ok(()); }
                let mut err = String::new();
                if let Some(mut s) = child.stderr.take() { let _ = s.read_to_string(&mut err); }
                return Err(format!("Ollama install script failed ({status}): {}", err.trim()));
            }
            Ok(None) => {
                pct = (pct + 0.15).min(18.0);
                emit(on, "install", "Installing Ollama", pct, None, None,
                     Some("Running Ollama's install script".into()));
                std::thread::sleep(Duration::from_millis(500));
            }
            Err(e) => return Err(format!("installer failed: {e}")),
        }
    }
}

fn find_in_path(name: &str) -> bool {
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| is_executable(&d.join(name))))
        .unwrap_or(false)
}

fn install(on: &Channel<SetupEvent>, cancel: &AtomicBool) -> Result<(), String> {
    emit(on, "install", "Installing Ollama", 2.0, None, None, None);
    match std::env::consts::OS {
        "macos" => install_macos(on, cancel),
        "linux" => install_linux(on, cancel),
        other => Err(format!("automatic Ollama install is not supported on {other} yet — install from ollama.com, then retry")),
    }
}

// ---------------------------------------------------------------- pull

/// One /api/pull NDJSON line -> (status, completed, total).
pub fn parse_pull_line(line: &str) -> Option<(String, Option<u64>, Option<u64>)> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
        return Some((format!("error: {err}"), None, None));
    }
    let status = v.get("status").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let completed = v.get("completed").and_then(|c| c.as_u64());
    let total = v.get("total").and_then(|t| t.as_u64());
    Some((status, completed, total))
}

/// Validate a user-typed Ollama model name (Settings Pull button).
/// Accepts `qwen3:8b`, `llama3.1`, `hf.co/user/repo:Q4_K_M`; rejects
/// empty/whitespace and cloud `provider:model` names (those need no pull).
pub fn validate_model_name(raw: &str) -> Result<String, String> {
    let model = raw.trim();
    if model.is_empty() {
        return Err("Type a model name first, e.g. qwen3:8b".into());
    }
    if model.chars().any(|c| c.is_whitespace()) {
        return Err(format!("\"{model}\" has spaces — model names look like qwen3:8b"));
    }
    if let Some((provider, _)) = model.split_once(':') {
        if matches!(provider.to_ascii_lowercase().as_str(),
                    "anthropic" | "claude" | "google" | "gemini" | "groq" | "openai" | "chatgpt") {
            return Err(format!("{model} is a cloud model — it needs an API key above, not a pull"));
        }
    }
    let ok = model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | ':'));
    if !ok || model.starts_with(['/', ':', '.', '-']) || model.ends_with(['/', ':']) || model.contains("..") {
        return Err(format!("\"{model}\" is not a valid model name — try qwen3:8b"));
    }
    Ok(model.to_string())
}

fn pull_model(host: &str, port: u16, model: &str, on: &Channel<SetupEvent>,
              cancel: &AtomicBool, label: &str, base: f64, span: f64) -> Result<(), String> {
    let body = serde_json::json!({ "model": model, "stream": true }).to_string();
    let stream = http_request(host, port, "POST", "/api/pull", Some(&body), Duration::from_secs(5))
        .map_err(|e| format!("could not reach Ollama to pull {model}: {e}"))?;
    // Short read timeout so cancel stays responsive during a 4.7GB pull.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut reader = BufReader::new(stream);
    let (status, chunked, _len) = read_headers(&mut reader).map_err(|e| e.to_string())?;
    if status != 200 { return Err(format!("Ollama pull returned HTTP {status}")); }

    // Aggregate per-layer progress: Ollama reports each layer separately.
    let mut layers: std::collections::HashMap<String, (u64, u64)> = Default::default();
    let mut pending = String::new();
    let mut failure: Option<String> = None;
    let handle = |bytes: &[u8], layers: &mut std::collections::HashMap<String, (u64, u64)>,
                      pending: &mut String, failure: &mut Option<String>| {
        pending.push_str(&String::from_utf8_lossy(bytes));
        while let Some(idx) = pending.find('\n') {
            let line: String = pending.drain(..=idx).collect();
            if let Some((st, completed, total)) = parse_pull_line(&line) {
                if let Some(err) = st.strip_prefix("error: ") {
                    *failure = Some(err.to_string());
                } else if let (Some(c), Some(t)) = (completed, total) {
                    if t > 0 { layers.insert(st.clone(), (c, t)); }
                }
                let (done, all): (u64, u64) = layers.values()
                    .fold((0, 0), |(d, a), (c, t)| (d + c, a + t));
                let frac = if all > 0 { done as f64 / all as f64 } else { 0.0 };
                emit(on, "pull", label.to_string(),
                     base + frac * span,
                     if all > 0 { Some(done) } else { None },
                     if all > 0 { Some(all) } else { None },
                     Some(if st.is_empty() || st.starts_with("pulling ") { "Pulling model layers".into() } else { st }));
            }
        }
    };

    let read_result = if chunked {
        // Chunked reader with cancel checks between chunks.
        let mut result = Ok(());
        loop {
            if cancel.load(Ordering::Relaxed) { result = Err("cancelled".to_string()); break; }
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    let size = usize::from_str_radix(line.trim().split(';').next().unwrap_or("0"), 16).unwrap_or(0);
                    if size == 0 { break; }
                    let mut remaining = size;
                    let mut buf = [0u8; 16384];
                    while remaining > 0 {
                        let take = remaining.min(buf.len());
                        match reader.read(&mut buf[..take]) {
                            Ok(0) => { remaining = 0; }
                            Ok(n) => { handle(&buf[..n], &mut layers, &mut pending, &mut failure); remaining -= n; }
                            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock
                                || e.kind() == std::io::ErrorKind::TimedOut => {
                                if cancel.load(Ordering::Relaxed) { result = Err("cancelled".into()); break; }
                            }
                            Err(e) => { result = Err(format!("pull stream failed: {e}")); break; }
                        }
                    }
                    if result.is_err() { break; }
                    let mut crlf = [0u8; 2];
                    let _ = reader.read_exact(&mut crlf);
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock
                    || e.kind() == std::io::ErrorKind::TimedOut => continue,
                Err(e) => { result = Err(format!("pull stream failed: {e}")); break; }
            }
        }
        result
    } else {
        let mut buf = [0u8; 16384];
        loop {
            if cancel.load(Ordering::Relaxed) { break Err("cancelled".to_string()); }
            match reader.read(&mut buf) {
                Ok(0) => break Ok(()),
                Ok(n) => handle(&buf[..n], &mut layers, &mut pending, &mut failure),
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock
                    || e.kind() == std::io::ErrorKind::TimedOut => continue,
                Err(e) => break Err(format!("pull stream failed: {e}")),
            }
        }
    };
    read_result?;
    if let Some(err) = failure { return Err(format!("model pull failed: {err}")); }
    Ok(())
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn ollama_status(state: State<'_, AppState>) -> OllamaStatus {
    let s = state.settings.lock().unwrap();
    status(&s.host, &s.model)
}

/// Quiet auto-start when everything is installed but Ollama is not running
/// (Settings → Start Ollama automatically). No install, no pull.
#[tauri::command]
pub fn ollama_start(state: State<'_, AppState>) -> Result<OllamaStatus, String> {
    let (host, model) = {
        let s = state.settings.lock().unwrap();
        (s.host.clone(), s.model.clone())
    };
    let st = status(&host, &model);
    if st.local_host && !st.running && st.binary_present {
        start_ollama()?;
    }
    Ok(status(&host, &model))
}

#[tauri::command]
pub fn ollama_setup_cancel(state: State<'_, AppState>) {
    state.ollama_cancel.store(true, Ordering::Relaxed);
}

/// Full setup: install (if missing or `reinstall`), start, pull (if missing
/// or `repull`). Progress streams on `on_event`; runs on a worker thread.
#[tauri::command]
pub async fn ollama_setup_run(
    state: State<'_, AppState>,
    reinstall: bool,
    repull: bool,
    on_event: Channel<SetupEvent>,
) -> Result<(), String> {
    let (host_raw, model) = {
        let s = state.settings.lock().unwrap();
        (s.host.clone(), s.model.clone())
    };
    let cancel = state.ollama_cancel.clone();
    cancel.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        run_setup(&host_raw, &model, reinstall, repull, &on_event, &cancel)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Pull exactly the model typed in Settings (not the Hermes setup flow):
/// streams /api/pull progress inline, no install overlay. Starts Ollama
/// first if it is installed but stopped.
#[tauri::command]
pub async fn ollama_model_pull(
    state: State<'_, AppState>,
    model: String,
    on_event: Channel<SetupEvent>,
) -> Result<(), String> {
    let model = validate_model_name(&model)?;
    let host_raw = { state.settings.lock().unwrap().host.clone() };
    let cancel = state.ollama_cancel.clone();
    cancel.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let result = (|| -> Result<(), String> {
            let (host, port, local) = parse_host(&host_raw);
            if http_get_json(&host, port, "/api/version").is_none() {
                if local && find_binary().is_some() {
                    emit(&on_event, "start", "Starting Ollama", 2.0, None, None, None);
                    start_ollama()?;
                    wait_running(&host, port, &cancel, 60)?;
                } else {
                    return Err(format!(
                        "Ollama is not answering at {host}:{port} — install/start it first (Local AI setup below), then pull {model}"));
                }
            }
            emit(&on_event, "pull", format!("Downloading {model}"), 0.0, None, None,
                 Some("Pulling from Ollama".into()));
            pull_model(&host, port, &model, &on_event, &cancel,
                       &format!("Downloading {model}"), 0.0, 100.0)?;
            let st = status(&host_raw, &model);
            if !st.model_present {
                return Err(format!("{model} still is not in Ollama after the pull — check the name and disk space, then retry"));
            }
            emit(&on_event, "ready", "Ready", 100.0, None, None, Some(format!("{model} is ready")));
            Ok(())
        })();
        match &result {
            Ok(()) => { let _ = on_event.send(SetupEvent::Done); }
            Err(e) if e == "cancelled" => { let _ = on_event.send(SetupEvent::Cancelled); }
            Err(e) => { let _ = on_event.send(SetupEvent::Error { message: e.clone() }); }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_setup(host_raw: &str, model: &str, reinstall: bool, repull: bool,
             on: &Channel<SetupEvent>, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    let result = (|| -> Result<(), String> {
        let (host, port, local) = parse_host(host_raw);
        if !local {
            return Err(format!("Ollama address {host_raw} is not this machine — install Ollama there, or change the address in Settings"));
        }
        let st = status(host_raw, model);
        if reinstall || !st.binary_present {
            install(on, cancel)?;
        } else {
            emit(on, "install", "Installing Ollama", 20.0, None, None, Some("Already installed".into()));
        }
        if cancel.load(Ordering::Relaxed) { return Err("cancelled".into()); }

        emit(on, "start", "Starting Ollama", 24.0, None, None, None);
        if http_get_json(&host, port, "/api/version").is_none() {
            start_ollama()?;
        }
        wait_running(&host, port, cancel, 60)?;
        emit(on, "start", "Starting Ollama", 30.0, None, None, Some("Ollama is answering".into()));

        let st = status(host_raw, model);
        if repull || !st.model_present {
            emit(on, "pull", format!("Downloading Hermes 3 8B ({model})"), 30.0, None, None,
                 Some("About 4.7 GB — this is the long part".into()));
            pull_model(&host, port, model, on, cancel, &format!("Downloading Hermes 3 8B ({model})"), 30.0, 68.0)?;
        }
        let st = status(host_raw, model);
        if !st.model_present {
            return Err(format!("{model} still is not in Ollama after the pull — retry, or check disk space"));
        }
        emit(on, "ready", "Ready", 100.0, None, None, Some(format!("{model} is ready")));
        Ok(())
    })();
    match &result {
        Ok(()) => { let _ = on.send(SetupEvent::Done); }
        Err(e) if e == "cancelled" => { let _ = on.send(SetupEvent::Cancelled); }
        Err(e) => { let _ = on.send(SetupEvent::Error { message: e.clone() }); }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_parsing() {
        assert_eq!(parse_host("http://127.0.0.1:11434"), ("127.0.0.1".into(), 11434, true));
        assert_eq!(parse_host("192.168.1.10"), ("192.168.1.10".into(), 11434, false));
        assert_eq!(parse_host("localhost:9999/"), ("localhost".into(), 9999, true));
        assert_eq!(parse_host(""), ("127.0.0.1".into(), 11434, true));
    }

    #[test]
    fn model_matching() {
        let models = vec!["hermes3:8b".to_string(), "llama3.1:latest".to_string()];
        assert!(model_matches(&models, "hermes3:8b"));
        assert!(model_matches(&models, "hermes3"));
        assert!(!model_matches(&models, "hermes3:70b"));
        assert!(!model_matches(&models, "mistral"));
    }

    #[test]
    fn typed_model_names() {
        assert_eq!(validate_model_name("  qwen3:8b ").unwrap(), "qwen3:8b");
        assert_eq!(validate_model_name("llama3.1").unwrap(), "llama3.1");
        assert_eq!(validate_model_name("hf.co/user/repo:Q4_K_M").unwrap(), "hf.co/user/repo:Q4_K_M");
        assert!(validate_model_name("").is_err());
        assert!(validate_model_name("   ").is_err());
        assert!(validate_model_name("qwen 3").is_err());
        assert!(validate_model_name("anthropic:claude-sonnet-4-5").is_err());
        assert!(validate_model_name("../etc").is_err());
    }

    #[test]
    fn pull_lines() {
        let (st, c, t) = parse_pull_line(r#"{"status":"pulling abc","total":100,"completed":40}"#).unwrap();
        assert_eq!((st.as_str(), c, t), ("pulling abc", Some(40), Some(100)));
        let (st, _, _) = parse_pull_line(r#"{"error":"no space left"}"#).unwrap();
        assert_eq!(st, "error: no space left");
        assert!(parse_pull_line("not json").is_none());
    }
}
