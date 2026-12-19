//! Hugging Face GGUF models: search the Hub, download a .gguf file with
//! progress, then import it into Ollama (`ollama create`) so it appears in
//! the model selector like any local model. HF token is optional (gated
//! repos / higher rate limits) and stored with the other provider keys.

use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;

use crate::AppState;

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(600))
        .build()
}

fn get_json(url: &str) -> Result<Value, String> {
    let mut req = agent().get(url).set("user-agent", "Portal-Terminal");
    if let Some(token) = crate::providers::get_key("huggingface") {
        req = req.set("authorization", &format!("Bearer {token}"));
    }
    match req.call() {
        Ok(resp) => resp.into_json().map_err(|e| format!("Hugging Face reply unreadable: {e}")),
        Err(ureq::Error::Status(code, _)) => Err(format!("Hugging Face returned HTTP {code}.")),
        Err(e) => Err(format!("Could not reach Hugging Face: {e}")),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HfModel {
    pub id: String,
    pub downloads: u64,
    pub likes: u64,
}

#[tauri::command]
pub fn hf_search(query: String) -> Result<Vec<HfModel>, String> {
    let q = query.trim().replace(' ', "%20");
    let url = format!(
        "https://huggingface.co/api/models?search={q}&filter=gguf&sort=downloads&direction=-1&limit=20");
    let v = get_json(&url)?;
    let mut out = vec![];
    if let Some(arr) = v.as_array() {
        for m in arr {
            if let Some(id) = m.get("id").and_then(|i| i.as_str()) {
                out.push(HfModel {
                    id: id.to_string(),
                    downloads: m.get("downloads").and_then(|d| d.as_u64()).unwrap_or(0),
                    likes: m.get("likes").and_then(|d| d.as_u64()).unwrap_or(0),
                });
            }
        }
    }
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HfFile {
    pub name: String,
    pub size: Option<u64>,
}

/// GGUF files in a repo (split parts excluded — single-file quants only).
pub fn gguf_files(siblings: &[Value]) -> Vec<HfFile> {
    let mut out: Vec<HfFile> = siblings.iter().filter_map(|s| {
        let name = s.get("rfilename")?.as_str()?;
        if !name.to_lowercase().ends_with(".gguf") || name.contains("-of-") {
            return None;
        }
        Some(HfFile {
            name: name.to_string(),
            size: s.get("size").and_then(|v| v.as_u64()),
        })
    }).collect();
    out.sort_by_key(|f| f.size.unwrap_or(u64::MAX));
    out
}

#[tauri::command]
pub fn hf_files(repo: String) -> Result<Vec<HfFile>, String> {
    let v = get_json(&format!("https://huggingface.co/api/models/{repo}?blobs=true"))?;
    let siblings = v.get("siblings").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    Ok(gguf_files(&siblings))
}

/// Ollama model name from a GGUF filename: `Qwen2.5-7B-Instruct-Q4_K_M.gguf`
/// -> `qwen2.5-7b-instruct-q4_k_m`.
pub fn model_name_for(file: &str) -> String {
    let stem = file.rsplit('/').next().unwrap_or(file);
    let stem = stem.strip_suffix(".gguf").or_else(|| stem.strip_suffix(".GGUF")).unwrap_or(stem);
    let name: String = stem.to_lowercase().chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
        .collect();
    name.trim_matches('-').to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum HfEvent {
    #[serde(rename_all = "camelCase")]
    Progress { label: String, percent: f64, completed_bytes: u64, total_bytes: Option<u64> },
    Done { model: String },
    Error { message: String },
    Cancelled,
}

fn models_dir() -> PathBuf {
    portal_core::paths::data_dir().join("models")
}

/// Download on a worker thread, then `ollama create` import. Progress and
/// result stream on `on_event`; hf_cancel stops the download.
#[tauri::command]
pub fn hf_download(
    state: State<'_, AppState>,
    repo: String,
    file: String,
    on_event: Channel<HfEvent>,
) -> Result<(), String> {
    let cancel = state.hf_cancel.clone();
    cancel.store(false, Ordering::SeqCst);
    std::thread::spawn(move || {
        let fail = |message: String| { let _ = on_event.send(HfEvent::Error { message }); };
        let dir = models_dir();
        if let Err(e) = std::fs::create_dir_all(&dir) {
            return fail(format!("Could not create models folder: {e}"));
        }
        let fname = file.rsplit('/').next().unwrap_or(&file).to_string();
        let dest = dir.join(&fname);
        if !dest.is_file() {
            let url = format!("https://huggingface.co/{repo}/resolve/main/{file}");
            let mut req = agent().get(&url).set("user-agent", "Portal-Terminal");
            if let Some(token) = crate::providers::get_key("huggingface") {
                req = req.set("authorization", &format!("Bearer {token}"));
            }
            let resp = match req.call() {
                Ok(r) => r,
                Err(ureq::Error::Status(code, _)) => return fail(format!(
                    "Hugging Face returned HTTP {code} downloading {fname}. Gated repo? Add an HF token in Settings.")),
                Err(e) => return fail(format!("Download failed: {e}")),
            };
            let total: Option<u64> = resp.header("content-length").and_then(|v| v.parse().ok());
            let tmp = dest.with_extension("gguf.part");
            let mut out = match std::fs::File::create(&tmp) {
                Ok(f) => f,
                Err(e) => return fail(format!("Could not write download: {e}")),
            };
            let mut reader = resp.into_reader();
            let mut buf = [0u8; 256 * 1024];
            let mut done: u64 = 0;
            loop {
                if cancel.load(Ordering::SeqCst) {
                    let _ = std::fs::remove_file(&tmp);
                    let _ = on_event.send(HfEvent::Cancelled);
                    return;
                }
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if out.write_all(&buf[..n]).is_err() {
                            return fail("Disk write failed during download.".into());
                        }
                        done += n as u64;
                        let percent = total.map(|t| done as f64 / t.max(1) as f64 * 90.0).unwrap_or(0.0);
                        let _ = on_event.send(HfEvent::Progress {
                            label: format!("Downloading {fname}"),
                            percent, completed_bytes: done, total_bytes: total,
                        });
                    }
                    Err(e) => return fail(format!("Download interrupted: {e}")),
                }
            }
            if let Err(e) = std::fs::rename(&tmp, &dest) {
                return fail(format!("Could not finish download: {e}"));
            }
        }
        // Import into Ollama so it shows in the selector.
        let model = model_name_for(&fname);
        let _ = on_event.send(HfEvent::Progress {
            label: format!("Importing into Ollama as {model}"),
            percent: 95.0, completed_bytes: 0, total_bytes: None,
        });
        let Some(ollama) = crate::ollama_setup::find_binary() else {
            return fail("Downloaded, but Ollama is not installed to import it. Run local AI setup first.".into());
        };
        let modelfile = dir.join(format!("{model}.Modelfile"));
        if std::fs::write(&modelfile, format!("FROM {}\n", dest.display())).is_err() {
            return fail("Could not write Modelfile for Ollama import.".into());
        }
        match std::process::Command::new(&ollama)
            .args(["create", &model, "-f"]).arg(&modelfile)
            .output()
        {
            Ok(out) if out.status.success() => {
                let _ = on_event.send(HfEvent::Done { model });
            }
            Ok(out) => fail(format!("ollama create failed: {}",
                String::from_utf8_lossy(&out.stderr).trim())),
            Err(e) => fail(format!("Could not run ollama create: {e}")),
        }
    });
    Ok(())
}

#[tauri::command]
pub fn hf_cancel(state: State<'_, AppState>) {
    state.hf_cancel.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn gguf_files_filters_and_sorts() {
        let siblings = vec![
            json!({"rfilename": "README.md"}),
            json!({"rfilename": "model-Q8_0.gguf", "size": 8000}),
            json!({"rfilename": "model-Q4_K_M.gguf", "size": 4000}),
            json!({"rfilename": "model-00001-of-00002.gguf", "size": 2000}),
        ];
        let files = gguf_files(&siblings);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].name, "model-Q4_K_M.gguf");
    }

    #[test]
    fn model_names_sanitize() {
        assert_eq!(model_name_for("Qwen2.5-7B-Instruct-Q4_K_M.gguf"), "qwen2.5-7b-instruct-q4_k_m");
        assert_eq!(model_name_for("sub/dir/My Model.gguf"), "my-model");
    }
}
