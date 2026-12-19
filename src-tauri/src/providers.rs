//! Cloud provider API keys (Claude/Anthropic, Gemini, Groq, ChatGPT/OpenAI).
//! Keys live in `<data_dir>/api-keys.json` with 0600 permissions on Unix
//! (OS-keychain storage is a later step; the file never leaves the machine
//! and keys are never returned to the UI, logged, or committed — status
//! only reports present + a last-4 hint). Chat streaming lives in chat.rs.

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::time::Duration;

pub const PROVIDERS: [&str; 5] = ["anthropic", "gemini", "groq", "openai", "huggingface"];
/// Providers that serve chat completions (HF is download-only).;
pub const CLOUD_PROVIDERS: [&str; 4] = ["anthropic", "gemini", "groq", "openai"];

pub fn provider_label(id: &str) -> &'static str {
    match id {
        "anthropic" => "Claude (Anthropic)",
        "gemini" => "Gemini (Google)",
        "groq" => "Groq",
        "openai" => "ChatGPT (OpenAI)",
        "huggingface" => "Hugging Face",
        _ => "Unknown provider",
    }
}

fn keys_file() -> PathBuf {
    portal_core::paths::data_dir().join("api-keys.json")
}

fn load_keys() -> Map<String, Value> {
    std::fs::read_to_string(keys_file())
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn save_keys(keys: &Map<String, Value>) -> Result<(), String> {
    let dir = portal_core::paths::data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = keys_file();
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, Value::Object(keys.clone()).to_string()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

pub fn get_key(provider: &str) -> Option<String> {
    load_keys()
        .get(provider)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Split a settings.model value into (provider, model). Cloud models are
/// stored as `provider:model-id` (model ids may themselves contain `/`,
/// e.g. Groq's `openai/gpt-oss-120b`); anything else is a local Ollama model.
pub fn split_model(model: &str) -> (&str, &str) {
    if let Some((p, m)) = model.split_once(':') {
        if CLOUD_PROVIDERS.contains(&p) && !m.is_empty() {
            return (p, m);
        }
    }
    ("ollama", model)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub provider: String,
    pub present: bool,
    /// Masked hint like `…a1b2`; never the key itself.
    pub hint: Option<String>,
}

fn status_for(provider: &str) -> KeyStatus {
    let key = get_key(provider);
    KeyStatus {
        provider: provider.to_string(),
        present: key.is_some(),
        hint: key.map(|k| {
            let tail: String = k.chars().rev().take(4).collect::<String>().chars().rev().collect();
            format!("…{tail}")
        }),
    }
}

#[tauri::command]
pub fn provider_keys_status() -> Vec<KeyStatus> {
    PROVIDERS.iter().map(|p| status_for(p)).collect()
}

#[tauri::command]
pub fn provider_key_set(provider: String, key: String) -> Result<KeyStatus, String> {
    if !PROVIDERS.contains(&provider.as_str()) {
        return Err(format!("unknown provider: {provider}"));
    }
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("key is empty".into());
    }
    let mut keys = load_keys();
    keys.insert(provider.clone(), json!(key));
    save_keys(&keys)?;
    Ok(status_for(&provider))
}

#[tauri::command]
pub fn provider_key_remove(provider: String) -> Result<KeyStatus, String> {
    if !PROVIDERS.contains(&provider.as_str()) {
        return Err(format!("unknown provider: {provider}"));
    }
    let mut keys = load_keys();
    keys.remove(&provider);
    save_keys(&keys)?;
    Ok(status_for(&provider))
}

#[derive(Debug, Serialize)]
pub struct KeyTest {
    pub ok: bool,
    pub message: String,
}

/// Cheap authenticated GET per provider (models list). Never echoes the key.
#[tauri::command]
pub fn provider_key_test(provider: String) -> KeyTest {
    let Some(key) = get_key(&provider) else {
        return KeyTest { ok: false, message: format!("No {} key saved yet.", provider_label(&provider)) };
    };
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(20))
        .build();
    let req = match provider.as_str() {
        "anthropic" => agent.get("https://api.anthropic.com/v1/models")
            .set("x-api-key", &key).set("anthropic-version", "2023-06-01"),
        "gemini" => agent.get(&format!(
            "https://generativelanguage.googleapis.com/v1beta/models?key={key}")),
        "groq" => agent.get("https://api.groq.com/openai/v1/models")
            .set("authorization", &format!("Bearer {key}")),
        "openai" => agent.get("https://api.openai.com/v1/models")
            .set("authorization", &format!("Bearer {key}")),
        "huggingface" => agent.get("https://huggingface.co/api/whoami-v2")
            .set("authorization", &format!("Bearer {key}")),
        _ => return KeyTest { ok: false, message: format!("unknown provider: {provider}") },
    };
    match req.call() {
        Ok(resp) if (200..300).contains(&resp.status()) => KeyTest {
            ok: true,
            message: format!("{} key works.", provider_label(&provider)),
        },
        Ok(resp) => KeyTest { ok: false, message: format!("{} returned HTTP {}.", provider_label(&provider), resp.status()) },
        Err(ureq::Error::Status(code, _)) => KeyTest {
            ok: false,
            message: if code == 401 || code == 403 {
                format!("{} rejected the key (HTTP {code}). Check it and try again.", provider_label(&provider))
            } else {
                format!("{} returned HTTP {code}.", provider_label(&provider))
            },
        },
        Err(e) => KeyTest { ok: false, message: format!("Could not reach {}: {e}", provider_label(&provider)) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_model_cloud_and_local() {
        assert_eq!(split_model("anthropic:claude-sonnet-4-5"), ("anthropic", "claude-sonnet-4-5"));
        assert_eq!(split_model("groq:openai/gpt-oss-120b"), ("groq", "openai/gpt-oss-120b"));
        assert_eq!(split_model("hermes3:8b"), ("ollama", "hermes3:8b"));
        assert_eq!(split_model("llama3.1"), ("ollama", "llama3.1"));
    }
}
