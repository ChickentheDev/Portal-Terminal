//! Settings (v0.3.9 `settings.json` schema, defaults and the validation
//! rules of the `settings:set` handler in `main.js`). Unknown keys are
//! preserved so a round-trip never drops data written by another version.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::Path;

pub const DEFAULT_INSTRUCTIONS: &str = include_str!("default_instructions.txt");
pub const DEFAULT_HOST: &str = "http://127.0.0.1:11434";
pub const DEFAULT_MODEL: &str = "hermes3:8b";
pub const LAYOUTS: &[&str] = &["stacked", "side"];
pub const GLASS_MODES: &[&str] = &["auto", "on", "off"];
pub const THEMES: &[&str] = &["dark", "light", "warp-dark", "dracula", "nord", "solarized-dark", "one-dark"];
pub const FONT_FAMILIES: &[&str] = &["system", "jetbrains", "fira", "plex"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snippet { pub name: String, pub prompt: String }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub host: String,
    pub model: String,
    pub ctx: i64,
    pub max_steps: i64,
    pub timeout: i64,
    pub theme: String,
    pub accent: String,
    pub term_font_family: String,
    pub chat_font_family: String,
    pub chat_font: i64,
    pub start_dir: String,
    pub instructions: String,
    pub snippets: Vec<Snippet>,
    pub term_font: i64,
    pub shell: String,
    pub auto_ollama: bool,
    pub nano_complete: bool,
    pub shell_integration: bool,
    pub project_context: bool,
    pub fallback_enabled: bool,
    pub fallback: Option<Vec<String>>,
    /// v0.4: chat/terminal arrangement, `stacked` (v0.3.9: chat above the
    /// terminal dock) or `side` (side by side). Pending Sam's call; one value
    /// drives the whole app shell.
    pub layout: String,
    /// v0.4 Liquid Glass: `auto` (UI drops to the plain renderer when frame
    /// times are bad), `on`, `off` (no glass at all).
    pub glass: String,
    /// Keys this version doesn't know (kept on save).
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            host: DEFAULT_HOST.into(),
            model: DEFAULT_MODEL.into(),
            ctx: 8192,
            max_steps: 15,
            timeout: 120,
            theme: "dark".into(),
            accent: String::new(),
            term_font_family: "system".into(),
            chat_font_family: "system".into(),
            chat_font: 15,
            start_dir: dirs::home_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
            instructions: DEFAULT_INSTRUCTIONS.into(),
            snippets: vec![],
            term_font: 13,
            shell: String::new(),
            auto_ollama: true,
            nano_complete: true,
            shell_integration: true,
            project_context: true,
            fallback_enabled: true,
            fallback: None,
            layout: "stacked".into(),
            glass: "auto".into(),
            extra: Map::new(),
        }
    }
}

fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

impl Settings {
    /// Apply the v0.3.9 `settings:set` clamps. Host normalization
    /// (ollamahost.js), snippet and fallback sanitizing land with dev3/dev4.
    pub fn normalized(mut self) -> Self {
        let d = Settings::default();
        if self.ctx <= 0 { self.ctx = 8192; }
        self.ctx = self.ctx.max(1024);
        if self.max_steps <= 0 { self.max_steps = 15; }
        if self.timeout <= 0 { self.timeout = 120; }
        self.timeout = self.timeout.max(5);
        self.model = self.model.trim().to_string();
        if self.model.is_empty() { self.model = DEFAULT_MODEL.into(); }
        if self.instructions.trim().is_empty() { self.instructions = DEFAULT_INSTRUCTIONS.into(); }
        if self.start_dir.is_empty() || !Path::new(&self.start_dir).exists() { self.start_dir = d.start_dir; }
        if self.term_font <= 0 { self.term_font = 13; }
        self.term_font = self.term_font.clamp(9, 28);
        if !THEMES.contains(&self.theme.as_str()) { self.theme = "dark".into(); }
        if !LAYOUTS.contains(&self.layout.as_str()) { self.layout = "stacked".into(); }
        if !GLASS_MODES.contains(&self.glass.as_str()) { self.glass = "auto".into(); }
        if !is_hex_color(&self.accent) { self.accent.clear(); }
        if !FONT_FAMILIES.contains(&self.term_font_family.as_str()) { self.term_font_family = "system".into(); }
        if !FONT_FAMILIES.contains(&self.chat_font_family.as_str()) { self.chat_font_family = "system".into(); }
        if self.chat_font <= 0 { self.chat_font = 15; }
        self.chat_font = self.chat_font.clamp(12, 20);
        self.shell = self.shell.trim().to_string();
        self
    }

    /// Load from a file; missing or corrupt = defaults (like v0.3.9).
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|t| serde_json::from_str::<Settings>(&t).ok())
            .map(Settings::normalized)
            .unwrap_or_default()
    }

    /// v0.3.9 `settings:set`: shallow-merge a JSON patch over the current
    /// settings, then normalize. Keys of the wrong type are an error (v0.3.9
    /// coerced with Number(); the typed UI never sends those). Unknown keys are
    /// kept in `extra`. A JSON `null` for a key resets it to its default.
    pub fn apply_patch(&self, patch: &Value) -> Result<Settings, String> {
        let obj = patch.as_object().ok_or("settings patch must be an object")?;
        let mut cur = serde_json::to_value(self).map_err(|e| e.to_string())?;
        let defaults = serde_json::to_value(Settings::default()).map_err(|e| e.to_string())?;
        let map = cur.as_object_mut().expect("settings serialize to an object");
        for (k, v) in obj {
            match (v, defaults.get(k)) {
                // `fallback` is legitimately nullable
                (Value::Null, Some(d)) if k != "fallback" => { map.insert(k.clone(), d.clone()); }
                _ => { map.insert(k.clone(), v.clone()); }
            }
        }
        let next: Settings = serde_json::from_value(cur).map_err(|e| format!("invalid settings: {e}"))?;
        Ok(next.normalized())
    }

    /// Save pretty-printed (v0.3.9 used JSON.stringify(settings, null, 2)), atomically.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() { std::fs::create_dir_all(dir)?; }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(self)?)?;
        std::fs::rename(tmp, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_merges_normalizes_and_keeps_layout() {
        let s = Settings::default();
        assert_eq!(s.layout, "stacked");
        let n = s.apply_patch(&serde_json::json!({"layout": "side", "termFont": 99, "myKey": 1})).unwrap();
        assert_eq!(n.layout, "side");
        assert_eq!(n.term_font, 28);
        assert_eq!(n.extra.get("myKey"), Some(&serde_json::json!(1)));
        let n2 = n.apply_patch(&serde_json::json!({"layout": "diagonal"})).unwrap();
        assert_eq!(n2.layout, "stacked");
        let n3 = n.apply_patch(&serde_json::json!({"layout": null})).unwrap();
        assert_eq!(n3.layout, "stacked");
        assert_eq!(s.glass, "auto");
        assert_eq!(s.apply_patch(&serde_json::json!({"glass": "off"})).unwrap().glass, "off");
        assert_eq!(s.apply_patch(&serde_json::json!({"glass": "max"})).unwrap().glass, "auto");
        assert!(n.apply_patch(&serde_json::json!({"termFont": "big"})).is_err());
        assert!(n.apply_patch(&serde_json::json!([1])).is_err());
        // round trip through disk keeps it
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("settings.json");
        n.save(&p).unwrap();
        assert_eq!(Settings::load(&p).layout, "side");
    }

    #[test]
    fn defaults_match_v039() {
        let s = Settings::default();
        assert_eq!(s.host, "http://127.0.0.1:11434");
        assert_eq!(s.model, "hermes3:8b");
        assert_eq!((s.ctx, s.max_steps, s.timeout, s.term_font, s.chat_font), (8192, 15, 120, 13, 15));
        assert!(s.instructions.starts_with("You are a friendly, careful assistant"));
        assert!(s.shell_integration && s.nano_complete && s.auto_ollama);
    }

    #[test]
    fn clamps_and_keeps_unknown_keys() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("settings.json");
        std::fs::write(&p, r#"{"termFont":99,"chatFont":1,"theme":"neon","accent":"red","ctx":10,"futureKey":{"a":1}}"#).unwrap();
        let s = Settings::load(&p);
        assert_eq!((s.term_font, s.chat_font, s.ctx), (28, 12, 1024));
        assert_eq!(s.theme, "dark");
        assert_eq!(s.accent, "");
        s.save(&p).unwrap();
        let back: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        assert_eq!(back["futureKey"]["a"], 1);
        assert_eq!(back["termFont"], 28);
    }

    #[test]
    fn corrupt_file_is_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("settings.json");
        std::fs::write(&p, "{nope").unwrap();
        assert_eq!(Settings::load(&p).model, "hermes3:8b");
    }
}
