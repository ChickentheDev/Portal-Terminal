//! Hotfix channel (Sam, 2026-12-19): UI fixes without a new version.
//!
//! On launch the app fetches `hotfix.json` from the GitHub repo (main).
//! If its `id` is newer than the stored one, the UI bundle it points to is
//! downloaded, sha256-verified against the manifest, and stored under
//! `<data_dir>/hotfix/`. It applies on the next restart/reload: the UI
//! loads it through the `hotfix://` protocol (served from that folder, so
//! CSP stays `script-src 'self' hotfix:` — no unsafe-inline/eval).
//!
//! Honest limit: a hotfix is JavaScript/CSS running in the webview. It can
//! patch UI behaviour and styling, but Rust/native changes still need a
//! real release. Trust root is the GitHub repo over HTTPS + the sha256 in
//! the manifest; bundle URLs are restricted to this repo.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

pub const MANIFEST_URL: &str =
    "https://raw.githubusercontent.com/ChickentheDev/Portal-Terminal/main/hotfix.json";
const MAX_BUNDLE_BYTES: u64 = 2 * 1024 * 1024;
const ALLOWED_URL_PREFIXES: [&str; 2] = [
    "https://raw.githubusercontent.com/ChickentheDev/Portal-Terminal/",
    "https://github.com/ChickentheDev/Portal-Terminal/releases/download/",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotfixManifest {
    pub id: u64,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub notes: Option<String>,
    /// Only apply to app versions >= this (e.g. "0.4.4").
    #[serde(default)]
    pub min_version: Option<String>,
    /// Only apply to app versions <= this.
    #[serde(default)]
    pub max_version: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredHotfix {
    id: u64,
    sha256: String,
    notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotfixStatus {
    /// Hotfix stored on disk (applies at boot); 0 = none.
    pub applied_id: u64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotfixCheck {
    /// "downloaded" (newer, stored, applies on restart/reload) | "current"
    pub status: String,
    pub id: u64,
    pub notes: Option<String>,
}

fn hotfix_dir() -> PathBuf { portal_core::paths::data_dir().join("hotfix") }
fn bundle_path() -> PathBuf { hotfix_dir().join("bundle.js") }
fn state_path() -> PathBuf { hotfix_dir().join("state.json") }

fn stored() -> StoredHotfix {
    std::fs::read_to_string(state_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(|s: &StoredHotfix| s.id > 0 && bundle_path().is_file())
        .unwrap_or_default()
}

fn version_tuple(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v')
        .split('-').next().unwrap_or("")
        .split('.')
        .map(|n| n.parse().unwrap_or(0))
        .collect()
}

/// Manifest applies to this app build?
pub fn version_applies(m: &HotfixManifest, app_version: &str) -> bool {
    let app = version_tuple(app_version);
    if let Some(min) = &m.min_version {
        if app < version_tuple(min) { return false; }
    }
    if let Some(max) = &m.max_version {
        if app > version_tuple(max) { return false; }
    }
    true
}

pub fn validate_manifest(m: &HotfixManifest) -> Result<(), String> {
    if m.id == 0 { return Ok(()); } // placeholder manifest: no hotfix
    if !ALLOWED_URL_PREFIXES.iter().any(|p| m.url.starts_with(p)) {
        return Err(format!("hotfix bundle URL is not in this repo: {}", m.url));
    }
    let sha = m.sha256.trim().to_ascii_lowercase();
    if sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("hotfix manifest sha256 is missing or malformed".into());
    }
    Ok(())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout_read(Duration::from_secs(30))
        .user_agent("Portal-Terminal hotfix")
        .build()
}

fn fetch_manifest() -> Result<HotfixManifest, String> {
    let resp = agent().get(MANIFEST_URL).call()
        .map_err(|e| format!("hotfix manifest fetch failed: {e}"))?;
    resp.into_json::<HotfixManifest>()
        .map_err(|e| format!("hotfix manifest is not valid JSON: {e}"))
}

fn download_bundle(m: &HotfixManifest) -> Result<Vec<u8>, String> {
    let resp = agent().get(&m.url).call()
        .map_err(|e| format!("hotfix bundle download failed: {e}"))?;
    let mut bytes = Vec::new();
    resp.into_reader()
        .take(MAX_BUNDLE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("hotfix bundle read failed: {e}"))?;
    if bytes.len() as u64 > MAX_BUNDLE_BYTES {
        return Err("hotfix bundle is larger than 2 MB — refusing".into());
    }
    let got = sha256_hex(&bytes);
    if got != m.sha256.trim().to_ascii_lowercase() {
        return Err(format!("hotfix sha256 mismatch (manifest {}, got {got}) — not applied", m.sha256));
    }
    Ok(bytes)
}

fn store(m: &HotfixManifest, bytes: &[u8]) -> Result<(), String> {
    let dir = hotfix_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("bundle.js.tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, bundle_path()).map_err(|e| e.to_string())?;
    let state = StoredHotfix {
        id: m.id,
        sha256: m.sha256.trim().to_ascii_lowercase(),
        notes: m.notes.clone(),
    };
    std::fs::write(state_path(), serde_json::to_string(&state).unwrap_or_default())
        .map_err(|e| e.to_string())
}

/// Serve the stored bundle at hotfix://localhost/bundle.js (registered in
/// main.rs). Anything else 404s; the file was sha256-verified at download.
pub fn serve_bundle(path: &str) -> (u16, &'static str, Vec<u8>) {
    if path != "/bundle.js" && path != "bundle.js" {
        return (404, "text/plain", b"not found".to_vec());
    }
    match std::fs::read(bundle_path()) {
        Ok(bytes) if stored().id > 0 => (200, "text/javascript", bytes),
        _ => (404, "text/plain", b"no hotfix stored".to_vec()),
    }
}

#[tauri::command]
pub fn hotfix_status() -> HotfixStatus {
    let s = stored();
    HotfixStatus { applied_id: s.id, notes: s.notes }
}

/// Check the manifest; download + verify + store a newer hotfix. The UI
/// applies it on restart/reload (boot loads the stored bundle).
#[tauri::command]
pub async fn hotfix_check() -> Result<HotfixCheck, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let m = fetch_manifest()?;
        validate_manifest(&m)?;
        let cur = stored();
        if m.id == 0 || m.id <= cur.id || !version_applies(&m, env!("CARGO_PKG_VERSION")) {
            return Ok(HotfixCheck { status: "current".into(), id: cur.id, notes: cur.notes });
        }
        let bytes = download_bundle(&m)?;
        store(&m, &bytes)?;
        Ok(HotfixCheck { status: "downloaded".into(), id: m.id, notes: m.notes })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(id: u64) -> HotfixManifest {
        HotfixManifest {
            id,
            url: "https://raw.githubusercontent.com/ChickentheDev/Portal-Terminal/main/hotfix/bundle-1.js".into(),
            sha256: "a".repeat(64),
            notes: None,
            min_version: None,
            max_version: None,
        }
    }

    #[test]
    fn sha256_known_vector() {
        assert_eq!(sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn manifest_validation() {
        assert!(validate_manifest(&manifest(1)).is_ok());
        assert!(validate_manifest(&manifest(0)).is_ok());
        let mut bad = manifest(1);
        bad.url = "https://evil.example/bundle.js".into();
        assert!(validate_manifest(&bad).is_err());
        let mut bad = manifest(1);
        bad.sha256 = "xyz".into();
        assert!(validate_manifest(&bad).is_err());
    }

    #[test]
    fn version_window() {
        let mut m = manifest(1);
        m.min_version = Some("0.4.4".into());
        m.max_version = Some("0.4.9".into());
        assert!(version_applies(&m, "0.4.4"));
        assert!(!version_applies(&m, "0.4.3"));
        assert!(!version_applies(&m, "0.5.0"));
    }
}
