//! Chat backend (dev3/dev4 surface the UI already invokes): chats CRUD
//! persisted one JSON file per chat under `<data_dir>/chats/` (same layout
//! as v0.3.9, old `{created,updated,messages:[{role,content}]}` files are
//! read and normalized), `chat_send` streaming Ollama `/api/chat` NDJSON
//! onto a Channel, plus `git_status`, `files_list`, `auto_get/set`.
//! Tool-approval agent loop is not here yet: `tool_decide` accepts and
//! records nothing because no approval events are emitted yet.

use crate::ollama_setup::{http_request, parse_host, read_chunked, read_headers};
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::State;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredChat {
    pub id: String,
    pub title: String,
    #[serde(default, alias = "created")]
    pub created_at: u64,
    #[serde(default, alias = "updated")]
    pub updated_at: u64,
    #[serde(default)]
    pub messages: Vec<Value>,
    #[serde(default)]
    pub pending: Vec<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    pub id: String,
    pub title: String,
    pub updated_at: u64,
}

fn summary(c: &StoredChat) -> ChatSummary {
    ChatSummary { id: c.id.clone(), title: c.title.clone(), updated_at: c.updated_at }
}

/// v0.3.9 message `{role:"assistant",content}` -> UI `{role:"ai",text}`.
fn normalize_message(m: &Value) -> Value {
    if m.get("text").is_some() {
        return m.clone();
    }
    let role = match m.get("role").and_then(|r| r.as_str()) {
        Some("assistant") | Some("ai") => "ai",
        Some("cmd") => "cmd",
        _ => "user",
    };
    let text = m.get("content").and_then(|c| c.as_str()).unwrap_or_default();
    json!({ "role": role, "text": text })
}

fn normalize(mut c: StoredChat) -> StoredChat {
    c.messages = c.messages.iter().map(normalize_message).collect();
    if c.created_at == 0 { c.created_at = c.updated_at; }
    c
}

fn chat_path(id: &str) -> PathBuf {
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    portal_core::paths::chats_dir().join(format!("{safe}.json"))
}

fn read_chat(id: &str) -> Option<StoredChat> {
    let raw = std::fs::read_to_string(chat_path(id)).ok()?;
    serde_json::from_str::<StoredChat>(&raw).ok().map(normalize)
}

fn write_chat(c: &StoredChat) -> Result<(), String> {
    let dir = portal_core::paths::chats_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = chat_path(&c.id);
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string(c).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn all_chats() -> Vec<StoredChat> {
    let mut out = vec![];
    if let Ok(entries) = std::fs::read_dir(portal_core::paths::chats_dir()) {
        for e in entries.flatten() {
            if e.path().extension().is_some_and(|x| x == "json") {
                if let Ok(raw) = std::fs::read_to_string(e.path()) {
                    if let Ok(c) = serde_json::from_str::<StoredChat>(&raw) {
                        out.push(normalize(c));
                    }
                }
            }
        }
    }
    out.sort_by_key(|c| std::cmp::Reverse(c.updated_at));
    out
}

#[tauri::command]
pub fn chats_list() -> Vec<ChatSummary> {
    all_chats().iter().map(summary).collect()
}

#[tauri::command]
pub fn chats_create(title: Option<String>) -> Result<ChatSummary, String> {
    let now = now_ms();
    let chat = StoredChat {
        id: format!("chat-{:x}-{:x}", now, std::process::id()),
        title: title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "New chat".into()),
        created_at: now,
        updated_at: now,
        messages: vec![],
        pending: vec![],
    };
    write_chat(&chat)?;
    Ok(summary(&chat))
}

#[tauri::command]
pub fn chats_get(chat_id: String) -> Result<StoredChat, String> {
    read_chat(&chat_id).ok_or_else(|| format!("unknown chat: {chat_id}"))
}

#[tauri::command]
pub fn chats_rename(chat_id: String, title: String) -> Result<ChatSummary, String> {
    let mut c = read_chat(&chat_id).ok_or_else(|| format!("unknown chat: {chat_id}"))?;
    c.title = title;
    c.updated_at = now_ms();
    write_chat(&c)?;
    Ok(summary(&c))
}

#[tauri::command]
pub fn chats_delete(state: State<'_, AppState>, chat_id: String) -> bool {
    if let Some(flag) = state.chat_stops.lock().unwrap().remove(&chat_id) {
        flag.store(true, Ordering::SeqCst);
    }
    std::fs::remove_file(chat_path(&chat_id)).is_ok()
}

// ------------------------------------------------------------------ chat_send

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatEvent {
    Stream { delta: String },
    Message { message: Value },
    Error { message: String },
    Done,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct ChatAttachment {
    pub name: String,
    #[serde(default)]
    pub mime: Option<String>,
    #[serde(default)]
    pub data: Option<String>,
}

/// Starts a turn on a worker thread; events stream on `on_event`.
/// History comes from the stored chat; the reply is persisted at the end
/// (partial reply too, if stopped).
#[tauri::command]
pub fn chat_send(
    state: State<'_, AppState>,
    chat_id: String,
    text: String,
    attachments: Option<Vec<ChatAttachment>>,
    on_event: Channel<ChatEvent>,
) -> Result<(), String> {
    let mut chat = read_chat(&chat_id).ok_or_else(|| format!("unknown chat: {chat_id}"))?;
    let (host, model, ctx, instructions) = {
        let s = state.settings.lock().unwrap();
        (s.host.clone(), s.model.clone(), s.ctx, s.instructions.clone())
    };
    let mut user_text = text.clone();
    if let Some(atts) = &attachments {
        for a in atts {
            user_text.push_str(&format!("\n[attachment: {}]", a.name));
        }
    }
    chat.messages.push(json!({ "role": "user", "text": text }));
    chat.updated_at = now_ms();
    write_chat(&chat)?;

    let mut history = vec![json!({ "role": "system", "content": instructions })];
    for m in &chat.messages {
        let role = match m.get("role").and_then(|r| r.as_str()) {
            Some("ai") => "assistant",
            Some("user") => "user",
            _ => continue,
        };
        let content = if role == "user" && m == chat.messages.last().unwrap() {
            user_text.clone()
        } else {
            m.get("text").and_then(|t| t.as_str()).unwrap_or_default().to_string()
        };
        if !content.is_empty() {
            history.push(json!({ "role": role, "content": content }));
        }
    }

    let stop = Arc::new(AtomicBool::new(false));
    state.chat_stops.lock().unwrap().insert(chat_id.clone(), stop.clone());
    let stops = state.chat_stops.clone();

    std::thread::spawn(move || {
        let finish = |reply: &str, err: Option<String>| {
            if !reply.is_empty() {
                if let Some(mut c) = read_chat(&chat_id) {
                    c.messages.push(json!({ "role": "ai", "text": reply }));
                    c.updated_at = now_ms();
                    let _ = write_chat(&c);
                }
                let _ = on_event.send(ChatEvent::Message {
                    message: json!({ "role": "ai", "text": reply }),
                });
            }
            if let Some(message) = err {
                let _ = on_event.send(ChatEvent::Error { message });
            }
            let _ = on_event.send(ChatEvent::Done);
            stops.lock().unwrap().remove(&chat_id);
        };

        let (h, port, _) = parse_host(&host);
        let body = json!({
            "model": model,
            "messages": history,
            "stream": true,
            "options": { "num_ctx": ctx },
        })
        .to_string();
        let stream = match http_request(&h, port, "POST", "/api/chat", Some(&body), Duration::from_secs(600)) {
            Ok(s) => s,
            Err(e) => {
                return finish("", Some(format!(
                    "Could not reach Ollama at {host} ({e}). Is it running? Settings → Agent & model can install/start it."
                )));
            }
        };
        let mut reader = BufReader::new(stream);
        let (status, chunked, len) = match read_headers(&mut reader) {
            Ok(v) => v,
            Err(e) => return finish("", Some(format!("Ollama connection failed: {e}"))),
        };
        if status != 200 {
            let mut buf = String::new();
            let _ = reader.read_to_string(&mut buf);
            return finish("", Some(format!("Ollama returned {status}: {}", buf.trim())));
        }

        let mut reply = String::new();
        let mut pending = String::new();
        let handle_line = |line: &str, reply: &mut String| {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if let Some(delta) = v.pointer("/message/content").and_then(|c| c.as_str()) {
                    if !delta.is_empty() {
                        reply.push_str(delta);
                        let _ = on_event.send(ChatEvent::Stream { delta: delta.to_string() });
                    }
                }
            }
        };
        let feed = |bytes: &[u8], reply: &mut String, pending: &mut String| {
            pending.push_str(&String::from_utf8_lossy(bytes));
            while let Some(i) = pending.find('\n') {
                let line: String = pending.drain(..=i).collect();
                handle_line(line.trim(), reply);
            }
        };
        if chunked {
            let mut r = &mut reply;
            let mut p = &mut pending;
            let stop_ref = &stop;
            let _ = read_chunked(&mut reader, &mut |bytes| {
                if !stop_ref.load(Ordering::SeqCst) {
                    feed(bytes, &mut r, &mut p);
                }
            });
        } else {
            let mut limited = reader.take(len.unwrap_or(u64::MAX));
            let mut buf = [0u8; 8192];
            loop {
                if stop.load(Ordering::SeqCst) { break; }
                match limited.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => feed(&buf[..n], &mut reply, &mut pending),
                }
            }
        }
        if !pending.trim().is_empty() && !stop.load(Ordering::SeqCst) {
            handle_line(pending.trim(), &mut reply);
        }
        if reply.is_empty() && !stop.load(Ordering::SeqCst) {
            finish("", Some(format!("Ollama returned no reply. Is model {model} pulled?")));
        } else {
            finish(&reply.clone(), None);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn chat_stop(state: State<'_, AppState>, chat_id: String) -> bool {
    match state.chat_stops.lock().unwrap().get(&chat_id) {
        Some(flag) => {
            flag.store(true, Ordering::SeqCst);
            true
        }
        None => false,
    }
}

/// No approval events are emitted yet (agent tool loop is dev4); accept the
/// decision so the UI card flow never errors.
#[tauri::command]
pub fn tool_decide(id: String, decision: String, remember: Option<bool>) {
    let _ = (id, decision, remember);
}

// ------------------------------------------------------------------ git/files

#[derive(Debug, Serialize)]
pub struct GitFile {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct GitStatus {
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub dirty: usize,
    pub files: Vec<GitFile>,
}

#[tauri::command]
pub fn git_status(cwd: String) -> Result<GitStatus, String> {
    let out = std::process::Command::new("git")
        .args(["-C", &cwd, "status", "--porcelain=v1", "--branch"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let (mut branch, mut ahead, mut behind) = (String::new(), 0, 0);
    let mut files = vec![];
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            branch = rest.split(['.', ' ']).next().unwrap_or_default().to_string();
            for part in rest.split(['[', ',', ']']) {
                let part = part.trim();
                if let Some(n) = part.strip_prefix("ahead ") { ahead = n.parse().unwrap_or(0); }
                if let Some(n) = part.strip_prefix("behind ") { behind = n.parse().unwrap_or(0); }
            }
        } else if line.len() > 3 {
            let code = &line[..2];
            let status = if code == "??" { "?".to_string() } else { code.trim().chars().next().unwrap_or('M').to_string() };
            files.push(GitFile { path: line[3..].replace('\\', "/"), status });
        }
    }
    Ok(GitStatus { branch, ahead, behind, dirty: files.len(), files })
}

#[derive(Debug, Serialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ignored: Option<bool>,
}

#[tauri::command]
pub fn files_list(cwd: String, path: Option<String>) -> Result<Vec<FileEntry>, String> {
    let rel = path.unwrap_or_default().replace('\\', "/");
    let rel = rel.trim_matches('/');
    if rel.split('/').any(|p| p == "..") {
        return Err("path escapes cwd".into());
    }
    let dir = if rel.is_empty() { PathBuf::from(&cwd) } else { Path::new(&cwd).join(rel) };
    let mut out = vec![];
    for e in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let meta = e.metadata().ok();
        let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
        out.push(FileEntry {
            path: if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") },
            kind: if is_dir { "dir" } else { "file" },
            size: if is_dir { None } else { meta.map(|m| m.len()) },
            ignored: if name == "node_modules" || name == ".git" || name == "target" { Some(true) } else { None },
            name,
        });
    }
    out.sort_by(|a, b| (a.kind != "dir", a.name.to_lowercase()).cmp(&(b.kind != "dir", b.name.to_lowercase())));
    Ok(out)
}

// ------------------------------------------------------------------ auto mode

#[derive(Debug, Serialize)]
pub struct AutoSettings {
    pub mode: String,
}

#[tauri::command]
pub fn auto_get(state: State<'_, AppState>) -> AutoSettings {
    let s = state.settings.lock().unwrap();
    let mode = s.extra.get("autoMode").and_then(|v| v.as_str()).unwrap_or("ask");
    AutoSettings { mode: if mode == "auto" { "auto".into() } else { "ask".into() } }
}

#[tauri::command]
pub fn auto_set(state: State<'_, AppState>, mode: String) -> Result<AutoSettings, String> {
    let mode = if mode == "auto" { "auto" } else { "ask" };
    let mut s = state.settings.lock().unwrap();
    s.extra.insert("autoMode".into(), json!(mode));
    s.save(&portal_core::paths::settings_file()).map_err(|e| e.to_string())?;
    Ok(AutoSettings { mode: mode.into() })
}

pub type ChatStops = Arc<std::sync::Mutex<HashMap<String, Arc<AtomicBool>>>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_message_normalizes() {
        let m = normalize_message(&json!({ "role": "assistant", "content": "hi" }));
        assert_eq!(m, json!({ "role": "ai", "text": "hi" }));
        let m = normalize_message(&json!({ "role": "user", "text": "yo" }));
        assert_eq!(m["text"], "yo");
    }

    #[test]
    fn old_chat_file_parses() {
        let c: StoredChat = serde_json::from_str(
            r#"{"id":"abc","title":"t","created":1,"updated":2,"messages":[{"role":"user","content":"hi"}]}"#,
        )
        .unwrap();
        let c = normalize(c);
        assert_eq!(c.created_at, 1);
        assert_eq!(c.messages[0]["text"], "hi");
    }
}
