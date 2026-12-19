//! Typed command surface. Mirrored 1:1 by `ui/src/api/` (TypeScript).
//! Naming: v0.3.9 `term:create` -> `term_create`, etc. (see ARCHITECTURE.md).

use crate::AppState;
use portal_core::{OscEvent, SessionId, SessionSink, SpawnOptions, SpawnResult};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermCreateArgs {
    pub cols: u16,
    pub rows: u16,
    pub cwd: Option<String>,
    /// Shell a restored tab had (used only if it still exists).
    pub shell: Option<String>,
    /// Ack-based backpressure; the UI must call `term_ack`. Default true.
    pub flow_control: Option<bool>,
}

/// Non-byte terminal events (JSON). Output bytes go on the separate raw channel.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TermEvent {
    /// OSC 133 marker; always sent after the bytes that preceded it.
    Osc { event: OscEvent },
    /// Shell exited (after the last output frame). `code` null if unknown.
    Exit { code: Option<i32> },
}

struct ChannelSink {
    data: Channel<InvokeResponseBody>,
    events: Channel<TermEvent>,
}

impl SessionSink for ChannelSink {
    fn data(&mut self, data: Vec<u8>) {
        // Raw body: arrives in JS as an ArrayBuffer (no JSON/base64 cost).
        let _ = self.data.send(InvokeResponseBody::Raw(data));
    }
    fn osc(&mut self, event: OscEvent) {
        let _ = self.events.send(TermEvent::Osc { event });
    }
    fn exit(&mut self, code: Option<i32>) {
        let _ = self.events.send(TermEvent::Exit { code });
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: &'static str,
    pub core_version: &'static str,
    pub platform: &'static str,
    pub data_dir: String,
    pub default_shell: String,
    pub shell_integration_dir: Option<String>,
    /// `PORTAL_START_VIEW` (chat|split|term) when set; the UI uses it only when
    /// no view is persisted yet. Lets QA start like v0.3.9 (chat view, no tab).
    pub start_view: Option<String>,
    /// `PORTAL_RENDERER` (webgl|canvas|dom) forces the xterm renderer (QA/bench).
    pub renderer: Option<String>,
    /// false when GL can only be software (no /dev/dri render node, or
    /// LIBGL_ALWAYS_SOFTWARE). WebKitGTK masks the WebGL renderer string
    /// ("Apple GPU"), so the UI cannot detect llvmpipe itself.
    pub hardware_gl: bool,
}

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> AppInfo {
    let s = state.settings.lock().unwrap();
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        core_version: portal_core::VERSION,
        platform: std::env::consts::OS,
        data_dir: portal_core::paths::data_dir().to_string_lossy().into_owned(),
        default_shell: portal_core::pty::resolve_shell(None, Some(&s.shell)),
        shell_integration_dir: state.integration_dir.as_ref().map(|p| p.to_string_lossy().into_owned()),
        start_view: std::env::var("PORTAL_START_VIEW")
            .ok()
            .filter(|v| matches!(v.as_str(), "chat" | "split" | "term")),
        renderer: std::env::var("PORTAL_RENDERER")
            .ok()
            .filter(|v| matches!(v.as_str(), "webgl" | "canvas" | "dom")),
        hardware_gl: hardware_gl(),
    }
}

fn hardware_gl() -> bool {
    if std::env::var("LIBGL_ALWAYS_SOFTWARE").map(|v| v != "0").unwrap_or(false) {
        return false;
    }
    if !cfg!(target_os = "linux") {
        return true;
    }
    std::fs::read_dir("/dev/dri")
        .map(|d| d.flatten().any(|e| e.file_name().to_string_lossy().starts_with("renderD")))
        .unwrap_or(false)
}

/// v0.3.9 `settings:set`: shallow patch, normalized (clamps), saved atomically
/// to settings.json, returns the full new settings. Unknown keys are kept.
#[tauri::command]
pub fn settings_set(state: State<'_, AppState>, patch: serde_json::Value) -> Result<portal_core::settings::Settings, String> {
    let mut cur = state.settings.lock().unwrap();
    let next = cur.apply_patch(&patch)?;
    next.save(&portal_core::paths::settings_file()).map_err(|e| format!("could not save settings: {e}"))?;
    *cur = next.clone();
    Ok(next)
}

/// Page zoom (Ctrl+= / Ctrl+- / Ctrl+0). Electron gave v0.3.9 this for free via
/// its View menu; here the UI drives it. Clamped to Chromium's 25%..500%.
#[tauri::command]
pub fn ui_set_zoom(webview: tauri::Webview, factor: f64) -> Result<f64, String> {
    let f = if factor.is_finite() { factor.clamp(0.25, 5.0) } else { 1.0 };
    webview.set_zoom(f).map_err(|e| e.to_string())?;
    Ok(f)
}

/// v0.3.9 `settings:get`.
#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> portal_core::settings::Settings {
    state.settings.lock().unwrap().clone()
}

/// v0.3.9 `term:create`. Returns `{ id, shell, pid, integrated }`.
#[tauri::command]
pub fn term_create(
    state: State<'_, AppState>,
    args: TermCreateArgs,
    on_data: Channel<InvokeResponseBody>,
    on_event: Channel<TermEvent>,
) -> Result<SpawnResult, String> {
    let (default_shell, integration) = {
        let s = state.settings.lock().unwrap();
        (s.shell.clone(), s.shell_integration)
    };
    let opts = SpawnOptions {
        cols: args.cols,
        rows: args.rows,
        cwd: args.cwd.filter(|c| !c.is_empty()).map(PathBuf::from),
        shell: args.shell,
        default_shell: Some(default_shell),
        integration_dir: if integration { state.integration_dir.clone() } else { None },
        flow_control: args.flow_control.unwrap_or(true),
        env: vec![],
    };
    state
        .pty
        .spawn(opts, Box::new(ChannelSink { data: on_data, events: on_event }))
        .map_err(|e| e.to_string())
}

/// v0.3.9 `term:write` (fire-and-forget there).
#[tauri::command]
pub fn term_write(state: State<'_, AppState>, id: SessionId, data: String) -> Result<(), String> {
    state.pty.write(id, data.as_bytes()).map_err(|e| e.to_string())
}

/// New: raw bytes (xterm.js `onBinary`, e.g. legacy mouse reports > 127).
#[tauri::command]
pub fn term_write_binary(state: State<'_, AppState>, id: SessionId, data: Vec<u8>) -> Result<(), String> {
    state.pty.write(id, &data).map_err(|e| e.to_string())
}

/// v0.3.9 `term:resize`.
#[tauri::command]
pub fn term_resize(state: State<'_, AppState>, id: SessionId, cols: u16, rows: u16) -> Result<(), String> {
    state.pty.resize(id, cols, rows).map_err(|e| e.to_string())
}

/// v0.3.9 `term:kill` (always true there; unknown ids are not an error).
#[tauri::command]
pub fn term_kill(state: State<'_, AppState>, id: SessionId) -> bool {
    let _ = state.pty.kill(id);
    true
}

/// New: flow-control ack after xterm.js has parsed `bytes` of output.
#[tauri::command]
pub fn term_ack(state: State<'_, AppState>, id: SessionId, bytes: usize) {
    let _ = state.pty.ack(id, bytes);
}

/// New: live session ids.
#[tauri::command]
pub fn term_list(state: State<'_, AppState>) -> Vec<SessionId> {
    state.pty.list()
}

/// Current working directory of a live PTY shell (Linux `/proc/<pid>/cwd`, macOS `lsof`).
#[tauri::command]
pub fn term_cwd(state: State<'_, AppState>, id: SessionId) -> Option<String> {
    let pid = state.pty.pid(id).ok().flatten()?;
    portal_core::session::process_cwd(pid)
}

/// Tab restore state (dev2): load `session.json` and replace missing cwds with startDir/$HOME.
#[tauri::command]
pub fn session_get(state: State<'_, AppState>) -> Option<portal_core::session::SessionState> {
    let start_dir = state.settings.lock().unwrap().start_dir.clone();
    let fallback = if !start_dir.is_empty() && std::path::Path::new(&start_dir).is_dir() {
        start_dir
    } else {
        portal_core::paths::home_dir().to_string_lossy().into_owned()
    };
    portal_core::session::load_session(&portal_core::paths::session_file(), &fallback)
}

fn refresh_live_cwds(pty: &portal_core::PtyManager, session: &mut portal_core::session::SessionState) {
    for t in &mut session.tabs {
        if let Some(tid) = t.term_id {
            if let Some(pid) = pty.pid(tid).ok().flatten() {
                if let Some(live) = portal_core::session::process_cwd(pid) {
                    t.cwd = live;
                }
            }
        }
    }
}

/// Flush the last known primary-tab layout with fresh live PTY cwds on window
/// close / app exit / signal (Timmy's D2-02).
pub fn flush_live_session(state: &AppState) {
    let mut snapshot = match state.last_session.lock().unwrap().clone() {
        Some(s) if !s.tabs.is_empty() => s,
        _ => return,
    };
    refresh_live_cwds(&state.pty, &mut snapshot);
    snapshot.updated = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let _ = portal_core::session::save_session(&portal_core::paths::session_file(), &snapshot);
    *state.last_session.lock().unwrap() = Some(snapshot);
}

/// Tab restore state (dev2): refresh live cwds for any attached termIds, cache
/// in AppState for close-time flush, and save `session.json` atomically.
#[tauri::command]
pub fn session_set(
    state: State<'_, AppState>,
    mut session: portal_core::session::SessionState,
) -> Result<bool, String> {
    refresh_live_cwds(&state.pty, &mut session);
    portal_core::session::save_session(&portal_core::paths::session_file(), &session)
        .map_err(|e| format!("could not save session: {e}"))?;
    *state.last_session.lock().unwrap() = Some(session);
    Ok(true)
}

/// Open a Portal Terminal GitHub release page in the system browser.
/// Restricted to this repo's releases so the webview cannot open arbitrary URLs.
#[tauri::command]
pub fn open_url(url: String) -> Result<bool, String> {
    const PREFIX: &str = "https://github.com/ChickentheDev/Portal-Terminal/releases";
    if !url.starts_with(PREFIX) || url.contains(char::is_whitespace) {
        return Err("only Portal Terminal release URLs can be opened".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", "start", ""]);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(&url)
        .spawn()
        .map_err(|e| format!("could not open browser: {e}"))?;
    Ok(true)
}
