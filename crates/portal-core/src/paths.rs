//! Data locations. v0.3.9 (Electron) keeps everything in
//! `app.getPath('userData')` = `$XDG_CONFIG_HOME/Portal Terminal`
//! (default `~/.config/Portal Terminal`), because `app.setName('Portal Terminal')`
//! runs before ready:
//!
//! - `settings.json` — pretty-printed settings (see [`crate::settings`])
//! - `session.json`  — tab restore state (see [`crate::session`]), atomic tmp+rename
//! - `chats/<id>.json` — one file per chat
//! - renderer `localStorage`: `view` (chat|split|term), `termHeight` (CSS px)
//!
//! v0.4.0 reads and writes the SAME directory so upgrading keeps chats,
//! settings and tabs (open question for Sam: keep it, or move to the Tauri
//! default `~/.local/share/org.portalterminal.PortalTerminal` with a one-time copy).

use std::path::PathBuf;

pub const APP_DIR_NAME: &str = "Portal Terminal";

/// `$XDG_CONFIG_HOME/Portal Terminal` (or `~/.config/Portal Terminal`).
pub fn data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("PORTAL_DATA_DIR") {
        if !dir.is_empty() { return PathBuf::from(dir); }
    }
    dirs::config_dir().unwrap_or_else(|| PathBuf::from(".config")).join(APP_DIR_NAME)
}
pub fn settings_file() -> PathBuf { data_dir().join("settings.json") }
pub fn session_file() -> PathBuf { data_dir().join("session.json") }
pub fn chats_dir() -> PathBuf { data_dir().join("chats") }
pub fn home_dir() -> PathBuf { dirs::home_dir().unwrap_or_else(|| PathBuf::from("/")) }
