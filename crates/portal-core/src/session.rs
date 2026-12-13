//! Tab restore state (port of v0.3.9 `tabrestore.js`).
//! Format: `{ version: 1, chatId, tabs: [{ cwd, shell }], activeTab, updated }`.
//! Corrupt / wrong-version / wrong-shape data is `None` (start clean).
//! Split partners are never saved.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const CURRENT_VERSION: u64 = 1;
pub const MAX_TABS: usize = 32;
pub const MAX_PATH_LEN: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedTab {
    pub cwd: String,
    pub shell: String,
    /// Optional live PTY session id (passed by UI so Rust can refresh live cwds
    /// on window close/exit; never serialized to `session.json`).
    #[serde(rename = "termId", default, skip_serializing)]
    pub term_id: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    pub version: u64,
    pub chat_id: String,
    pub tabs: Vec<SavedTab>,
    pub active_tab: usize,
    pub updated: u64,
}

fn parse_tab(t: &Value) -> Option<SavedTab> {
    let o = t.as_object()?;
    let cwd = o.get("cwd")?.as_str()?;
    if cwd.is_empty() || cwd.len() > MAX_PATH_LEN { return None; }
    let shell = match o.get("shell") {
        None => "",
        Some(v) => v.as_str()?,
    };
    if shell.len() > MAX_PATH_LEN { return None; }
    Some(SavedTab { cwd: cwd.into(), shell: shell.into(), term_id: None })
}

fn clamp_active(v: Option<&Value>, n: usize) -> usize {
    if n == 0 { return 0; }
    match v.and_then(Value::as_i64) { Some(i) if i > 0 => (i as usize).min(n - 1), _ => 0 }
}

/// Parse saved JSON text. `None` for anything unusable.
pub fn parse_session(raw: &str) -> Option<SessionState> {
    let data: Value = serde_json::from_str(raw).ok()?;
    let o = data.as_object()?;
    if o.get("version")?.as_u64()? != CURRENT_VERSION { return None; }
    let chat_id = o.get("chatId")?.as_str()?;
    if chat_id.is_empty() { return None; }
    let tabs: Vec<SavedTab> = o.get("tabs")?.as_array()?.iter().filter_map(parse_tab).take(MAX_TABS).collect();
    let active_tab = clamp_active(o.get("activeTab"), tabs.len());
    let updated = o.get("updated").and_then(Value::as_u64).unwrap_or(0);
    Some(SessionState { version: CURRENT_VERSION, chat_id: chat_id.into(), tabs, active_tab, updated })
}

/// Tabs whose cwd no longer exists open in `default_dir` instead.
pub fn sanitize_session(mut s: SessionState, exists: impl Fn(&str) -> bool, default_dir: &str) -> SessionState {
    for t in &mut s.tabs { if !exists(&t.cwd) { t.cwd = default_dir.into(); } }
    s
}

/// Load and sanitize `session.json`. Returns `None` if missing or corrupt.
pub fn load_session(path: &std::path::Path, default_dir: &str) -> Option<SessionState> {
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed = parse_session(&raw)?;
    Some(sanitize_session(parsed, |p| std::path::Path::new(p).is_dir(), default_dir))
}

/// Save `session.json` atomically (pid/time-unique tmp + mode 0600 + fsync + rename),
/// normalizing version, tab cap and activeTab (preserving active tab across filtered entries).
pub fn save_session(path: &std::path::Path, state: &SessionState) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir)?; }
    let mut tabs: Vec<SavedTab> = Vec::with_capacity(state.tabs.len().min(MAX_TABS));
    let mut active_tab = 0usize;
    let mut active_mapped = false;
    for (i, t) in state.tabs.iter().enumerate() {
        if t.cwd.is_empty() || t.cwd.len() > MAX_PATH_LEN || t.shell.len() > MAX_PATH_LEN {
            continue;
        }
        if i == state.active_tab {
            active_tab = tabs.len();
            active_mapped = true;
        }
        tabs.push(t.clone());
        if tabs.len() >= MAX_TABS { break; }
    }
    if tabs.is_empty() {
        active_tab = 0;
    } else if !active_mapped {
        active_tab = state.active_tab.min(tabs.len() - 1);
    }
    let clean = SessionState {
        version: CURRENT_VERSION,
        chat_id: if state.chat_id.is_empty() { "default".into() } else { state.chat_id.clone() },
        tabs,
        active_tab,
        updated: state.updated,
    };
    let payload = serde_json::to_string_pretty(&clean)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let pid = std::process::id();
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("session.json");
    let tmp = path.with_file_name(format!(".{name}.{pid}.{nanos}.tmp"));
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let write_res = (|| -> std::io::Result<()> {
        let mut f = opts.open(&tmp)?;
        f.write_all(payload.as_bytes())?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/// Best-effort current working directory of a live shell process.
pub fn process_cwd(pid: u32) -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        let p = std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?;
        if p.is_dir() { return p.to_str().map(str::to_owned); }
        None
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("lsof")
            .args(["-a", "-d", "cwd", "-Fn", "-p", &pid.to_string()])
            .output()
            .ok()?;
        if !out.status.success() { return None; }
        let s = String::from_utf8_lossy(&out.stdout);
        for line in s.lines() {
            if let Some(rest) = line.strip_prefix('n') {
                if std::path::Path::new(rest).is_dir() { return Some(rest.to_owned()); }
            }
        }
        None
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = pid;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_clamps() {
        let s = parse_session(r#"{"version":1,"chatId":"abc","tabs":[{"cwd":"/tmp"},{"cwd":""},{"cwd":"/x","shell":5},{"cwd":"/y","shell":"/bin/zsh"}],"activeTab":9}"#).unwrap();
        assert_eq!(s.tabs, vec![SavedTab { cwd: "/tmp".into(), shell: "".into(), term_id: None }, SavedTab { cwd: "/y".into(), shell: "/bin/zsh".into(), term_id: None }]);
        assert_eq!(s.active_tab, 1);
    }

    #[test]
    fn rejects_bad_data() {
        assert!(parse_session("not json").is_none());
        assert!(parse_session(r#"{"version":2,"chatId":"a","tabs":[]}"#).is_none());
        assert!(parse_session(r#"{"version":1,"chatId":"","tabs":[]}"#).is_none());
        assert!(parse_session(r#"{"version":1,"chatId":"a"}"#).is_none());
    }

    #[test]
    fn caps_tabs_and_sanitizes() {
        let tabs: Vec<String> = (0..40).map(|i| format!(r#"{{"cwd":"/d{i}"}}"#)).collect();
        let s = parse_session(&format!(r#"{{"version":1,"chatId":"a","tabs":[{}]}}"#, tabs.join(","))).unwrap();
        assert_eq!(s.tabs.len(), MAX_TABS);
        let s = sanitize_session(s, |p| p == "/d0", "/home/me");
        assert_eq!(s.tabs[0].cwd, "/d0");
        assert_eq!(s.tabs[1].cwd, "/home/me");
    }

    #[test]
    fn saves_loads_and_sanitizes_on_disk() {
        let dir = std::env::temp_dir().join(format!("portal-session-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("session.json");
        let existing = std::env::temp_dir().to_string_lossy().into_owned();
        let state = SessionState {
            version: 99,
            chat_id: "".into(),
            tabs: vec![
                SavedTab { cwd: existing.clone(), shell: "/bin/bash".into(), term_id: Some(7) },
                SavedTab { cwd: "/definitely/missing/portal/path".into(), shell: "".into(), term_id: None },
            ],
            active_tab: 5,
            updated: 12345,
        };
        save_session(&file, &state).unwrap();
        let loaded = load_session(&file, "/fallback").unwrap();
        assert_eq!(loaded.version, CURRENT_VERSION);
        assert_eq!(loaded.chat_id, "default");
        assert_eq!(loaded.active_tab, 1);
        assert_eq!(loaded.tabs[0].cwd, existing);
        assert_eq!(loaded.tabs[1].cwd, "/fallback");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reads_own_process_cwd() {
        let cwd = process_cwd(std::process::id()).unwrap();
        assert!(std::path::Path::new(&cwd).is_dir());
    }

    #[test]
    fn save_session_preserves_active_tab_and_mode_0600() {
        let dir = std::env::temp_dir().join(format!("portal-session-mode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("session.json");
        let existing = std::env::temp_dir().to_string_lossy().into_owned();
        let state = SessionState {
            version: 1,
            chat_id: "c1".into(),
            tabs: vec![
                SavedTab { cwd: "".into(), shell: "".into(), term_id: None },
                SavedTab { cwd: existing.clone(), shell: "/bin/bash".into(), term_id: Some(1) },
                SavedTab { cwd: existing.clone(), shell: "/bin/sh".into(), term_id: Some(2) },
            ],
            active_tab: 2,
            updated: 42,
        };
        save_session(&file, &state).unwrap();
        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(!raw.contains("termId"), "termId must not be serialized to disk");
        let loaded = load_session(&file, "/fallback").unwrap();
        assert_eq!(loaded.tabs.len(), 2);
        assert_eq!(loaded.active_tab, 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
