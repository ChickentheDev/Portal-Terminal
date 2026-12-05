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
pub struct SavedTab { pub cwd: String, pub shell: String }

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
    Some(SavedTab { cwd: cwd.into(), shell: shell.into() })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_clamps() {
        let s = parse_session(r#"{"version":1,"chatId":"abc","tabs":[{"cwd":"/tmp"},{"cwd":""},{"cwd":"/x","shell":5},{"cwd":"/y","shell":"/bin/zsh"}],"activeTab":9}"#).unwrap();
        assert_eq!(s.tabs, vec![SavedTab { cwd: "/tmp".into(), shell: "".into() }, SavedTab { cwd: "/y".into(), shell: "/bin/zsh".into() }]);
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
}
