//! Chat backend (dev3/dev4 surface the UI already invokes): chats CRUD
//! persisted one JSON file per chat under `<data_dir>/chats/` (same layout
//! as v0.3.9, old `{created,updated,messages:[{role,content}]}` files are
//! read and normalized), `chat_send` streaming Ollama `/api/chat` NDJSON
//! onto a Channel, plus `git_status`, `files_list`, `auto_get/set`.
//! Agent tool loop: the model gets Ollama `tools` plus a fenced-JSON
//! fallback protocol; plain ```bash blocks are also routed through the
//! approval card. Approved commands run in the working directory, results
//! feed back to the model, loop capped by settings.max_steps.

use crate::ollama_setup::{http_request, parse_host, read_chunked, read_headers};
use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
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
    Approval {
        id: String,
        kind: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        command: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        path: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        lines: Option<Vec<Value>>,
    },
    Running { command: Option<String> },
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

// ------------------------------------------------------------ agent tools

#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub name: String,
    pub args: Value,
}

const TOOL_PROTOCOL: &str = "\n\nTOOL USE — you can act on this computer. When the user asks you to look at, find, run, read, or change anything, DO it with a tool instead of telling the user commands to run.\nEmit exactly one tool call per reply as a fenced block:\n```tool\n{\"name\":\"run_command\",\"command\":\"ls ~/Documents/*.blend\"}\n```\nTools: run_command {command}, file_read {path}, file_list {path}, file_write {path, content}, file_edit {path, find, replace}. Paths are relative to the working directory unless absolute. After a tool call, stop and wait — the result comes back as a [tool result] message, then continue or answer. Never put shell commands in ```bash blocks as instructions for the user; use run_command. Plain text with no tool block is your final answer.";

/// Mode-aware access instructions appended to the system prompt. Full-Access
/// must read as unrestricted or small models ask permission / invent path
/// limits (Sam, 2026-12-19: Full-Access still asked, then claimed Documents
/// was outside the working directory).
pub fn access_prompt(mode: &str) -> &'static str {
    match mode {
        "full" | "auto" => "\nACCESS MODE: Full-Access. The user has granted unrestricted access to this computer. NEVER ask for confirmation or permission — just execute with a tool immediately. You may read, write, move, zip, and run commands anywhere on this machine, including ~/Documents, ~/Downloads, and any absolute path; nothing is 'outside the working directory' and no folder needs extra permission. If a tool errors, try another approach yourself instead of asking the user.",
        "approve" => "\nACCESS MODE: Approve for me. Safe actions run automatically; destructive, network, or privilege actions ask the user first via an approval card. Do not ask permission in text — emit the tool call and the app handles approval.",
        _ => "\nACCESS MODE: Ask for approval. Emit tool calls directly; the app shows the user an approval card before anything runs. Do not ask permission in text.",
    }
}

/// True when a plain-text reply is asking permission / claiming it cannot
/// access something instead of emitting a tool call.
pub fn asks_permission(text: &str) -> bool {
    let t = text.to_lowercase();
    ["confirm if", "please confirm", "shall i", "should i proceed", "okay for me to",
     "ok for me to", "permission", "unable to access", "cannot access", "can't access",
     "outside the working directory", "outside your working directory"]
        .iter().any(|p| t.contains(p))
}

fn tool_defs(mcp_tools: &[crate::mcp::McpTool]) -> Value {
    let f = |name: &str, desc: &str, props: Value, req: Value| json!({
        "type": "function",
        "function": { "name": name, "description": desc,
            "parameters": { "type": "object", "properties": props, "required": req } }
    });
    let mut defs = vec![
        f("run_command", "Run a shell command in the working directory", json!({"command":{"type":"string"}}), json!(["command"])),
        f("file_read", "Read a text file", json!({"path":{"type":"string"}}), json!(["path"])),
        f("file_list", "List a directory", json!({"path":{"type":"string"}}), json!([])),
        f("file_write", "Write a whole file", json!({"path":{"type":"string"},"content":{"type":"string"}}), json!(["path","content"])),
        f("file_edit", "Replace exact text in a file", json!({"path":{"type":"string"},"find":{"type":"string"},"replace":{"type":"string"}}), json!(["path","find","replace"])),
    ];
    for t in mcp_tools {
        defs.push(f(&t.exposed_name(),
            &format!("[MCP: {}] {}", t.server_name, t.description),
            t.input_schema.get("properties").cloned().unwrap_or(json!({})),
            t.input_schema.get("required").cloned().unwrap_or(json!([]))));
    }
    json!(defs)
}

/// Parse tool calls from a model reply: native Ollama tool_calls first,
/// then ```tool fenced JSON, then plain ```bash/sh blocks (small models
/// often ignore the protocol and just print commands — route those through
/// approval instead of showing them as instructions).
pub fn parse_tool_calls(reply: &str, native: &[Value]) -> Vec<ToolCall> {
    let mut out = vec![];
    for tc in native {
        let name = tc.pointer("/function/name").and_then(|v| v.as_str()).unwrap_or_default();
        if name.is_empty() { continue; }
        let args = match tc.pointer("/function/arguments") {
            Some(Value::String(s)) => serde_json::from_str(s).unwrap_or(json!({})),
            Some(v) => v.clone(),
            None => json!({}),
        };
        out.push(ToolCall { name: name.to_string(), args });
    }
    if !out.is_empty() { return out; }
    let mut rest = reply;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let Some(nl) = after.find('\n') else { break };
        let lang = after[..nl].trim().to_lowercase();
        let body = &after[nl + 1..];
        let Some(end) = body.find("```") else { break };
        let block = body[..end].trim();
        match lang.as_str() {
            "tool" | "tool_call" | "json" => {
                if let Ok(v) = serde_json::from_str::<Value>(block) {
                    if let Some(name) = v.get("name").and_then(|n| n.as_str()) {
                        let args = v.get("arguments").or_else(|| v.get("args")).cloned().unwrap_or_else(|| v.clone());
                        out.push(ToolCall { name: name.to_string(), args });
                    }
                }
            }
            "bash" | "sh" | "shell" | "zsh" => {
                let cmd: Vec<&str> = block.lines().map(|l| l.trim().trim_start_matches("$ "))
                    .filter(|l| !l.is_empty() && !l.starts_with('#')).collect();
                if !cmd.is_empty() {
                    out.push(ToolCall { name: "run_command".into(), args: json!({ "command": cmd.join("\n") }) });
                }
            }
            _ => {}
        }
        rest = &body[end + 3..];
    }
    out
}

/// Reply text with tool fences removed (what the user should see).
fn visible_text(reply: &str) -> String {
    let mut out = String::new();
    let mut rest = reply;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let Some(nl) = after.find('\n') else { break };
        let lang = after[..nl].trim().to_lowercase();
        let body = &after[nl + 1..];
        let Some(end) = body.find("```") else {
            out.push_str(&rest[..start]);
            return out.trim().to_string();
        };
        if matches!(lang.as_str(), "tool" | "tool_call" | "bash" | "sh" | "shell" | "zsh") {
            out.push_str(&rest[..start]);
        } else {
            out.push_str(&rest[..start + 3 + nl + 1 + end + 3]);
        }
        rest = &body[end + 3..];
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn expand_home(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = dirs_home() { return home.join(rest); }
    }
    PathBuf::from(p)
}
fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// Resolve a tool path. Ask/Approve: inside working dir or home only.
/// Full-Access: any path on the machine. Credential stores (.ssh/.aws/.gnupg
/// and secret-named files) stay refused for file tools in every mode —
/// run_command is unrestricted in Full-Access regardless.
fn safe_path(cwd: &Path, raw: &str) -> Result<PathBuf, String> {
    safe_path_mode(cwd, raw, "ask")
}

pub fn safe_path_mode(cwd: &Path, raw: &str, mode: &str) -> Result<PathBuf, String> {
    let p = expand_home(raw);
    let joined = if p.is_absolute() { p } else { cwd.join(p) };
    // Lexical normalization (no filesystem access needed for new files).
    let mut norm = PathBuf::new();
    for c in joined.components() {
        match c {
            std::path::Component::ParentDir => { norm.pop(); }
            std::path::Component::CurDir => {}
            other => norm.push(other.as_os_str()),
        }
    }
    let home = dirs_home().unwrap_or_else(|| cwd.to_path_buf());
    let unrestricted = matches!(mode, "full" | "auto");
    if !unrestricted && !norm.starts_with(cwd) && !norm.starts_with(&home) {
        return Err(format!("path outside working directory/home: {raw}"));
    }
    for part in norm.components() {
        let s = part.as_os_str().to_string_lossy();
        if matches!(s.as_ref(), ".ssh" | ".aws" | ".gnupg") || (!unrestricted && matches!(s.as_ref(), ".git" | "node_modules" | "dist")) {
            return Err(format!("refusing to touch {s}"));
        }
    }
    let name = norm.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    if name == ".env" || name.starts_with(".env.") || name.ends_with(".pem") || name.ends_with(".key")
        || name.starts_with("id_rsa") || name.contains("credential") || name.contains("secret") {
        return Err("refusing to touch secret files".into());
    }
    Ok(norm)
}

fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max { return s.to_string(); }
    let mut end = max;
    while !s.is_char_boundary(end) { end -= 1; }
    format!("{}\n…[truncated {} bytes]", &s[..end], s.len() - max)
}

struct ToolOutcome {
    /// Text fed back to the model.
    result: String,
    /// Chat message to persist/show (cmd card), if any.
    card: Option<Value>,
}

fn run_shell(command: &str, cwd: &Path, timeout_s: u64, stop: &AtomicBool) -> ToolOutcome {
    let started = std::time::Instant::now();
    let mut cmd = if cfg!(windows) {
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = std::process::Command::new("/bin/sh");
        c.args(["-lc", command]);
        c
    };
    let child = cmd.current_dir(cwd)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => return ToolOutcome { result: format!("failed to start: {e}"), card: None },
    };
    // Drain pipes on threads so a chatty command cannot deadlock on a full pipe.
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_t = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = out_pipe.as_mut() { let _ = p.read_to_string(&mut s); }
        s
    });
    let err_t = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = err_pipe.as_mut() { let _ = p.read_to_string(&mut s); }
        s
    });
    let deadline = started + Duration::from_secs(timeout_s.max(5));
    let (code, note) = loop {
        match child.try_wait() {
            Ok(Some(status)) => break (status.code(), String::new()),
            Ok(None) => {
                if stop.load(Ordering::SeqCst) {
                    let _ = child.kill();
                    break (None, "stopped by user".to_string());
                }
                if std::time::Instant::now() > deadline {
                    let _ = child.kill();
                    break (None, format!("timed out after {timeout_s}s"));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => break (None, e.to_string()),
        }
    };
    let stdout = out_t.join().unwrap_or_default();
    let stderr = err_t.join().unwrap_or_default();
    let ms = started.elapsed().as_millis() as u64;
    let mut output = stdout;
    if !stderr.trim().is_empty() {
        if !output.is_empty() && !output.ends_with('\n') { output.push('\n'); }
        output.push_str(&stderr);
    }
    if !note.is_empty() {
        if !output.is_empty() && !output.ends_with('\n') { output.push('\n'); }
        output.push_str(&note);
    }
    let output = truncate(output.trim_end(), 20_000);
    let result = format!("exit code: {}\n{}", code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
        if output.is_empty() { "(no output)".to_string() } else { output.clone() });
    ToolOutcome {
        result,
        card: Some(json!({ "role": "cmd", "command": command, "code": code, "ms": ms, "output": output })),
    }
}

fn execute_tool(call: &ToolCall, cwd: &Path, timeout_s: u64, stop: &AtomicBool, mode: &str, mcp_clients: &mut [crate::mcp::McpClient], mcp_tools: &[crate::mcp::McpTool]) -> ToolOutcome {
    let arg = |k: &str| call.args.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    match call.name.as_str() {
        "run_command" => {
            let command = arg("command");
            if command.trim().is_empty() {
                return ToolOutcome { result: "error: empty command".into(), card: None };
            }
            run_shell(&command, cwd, timeout_s, stop)
        }
        "file_read" => match safe_path_mode(cwd, &arg("path"), mode) {
            Ok(p) => match std::fs::read_to_string(&p) {
                Ok(text) => ToolOutcome { result: truncate(&text, 20_000), card: None },
                Err(e) => ToolOutcome { result: format!("error reading {}: {e}", p.display()), card: None },
            },
            Err(e) => ToolOutcome { result: format!("error: {e}"), card: None },
        },
        "file_list" => {
            let raw = arg("path");
            match safe_path_mode(cwd, if raw.is_empty() { "." } else { &raw }, mode) {
                Ok(p) => match std::fs::read_dir(&p) {
                    Ok(entries) => {
                        let mut names: Vec<String> = entries.flatten().map(|e| {
                            let n = e.file_name().to_string_lossy().into_owned();
                            if e.path().is_dir() { format!("{n}/") } else { n }
                        }).collect();
                        names.sort();
                        ToolOutcome { result: if names.is_empty() { "(empty)".into() } else { names.join("\n") }, card: None }
                    }
                    Err(e) => ToolOutcome { result: format!("error listing {}: {e}", p.display()), card: None },
                },
                Err(e) => ToolOutcome { result: format!("error: {e}"), card: None },
            }
        }
        "file_write" => match safe_path_mode(cwd, &arg("path"), mode) {
            Ok(p) => {
                if let Some(parent) = p.parent() { let _ = std::fs::create_dir_all(parent); }
                let before = std::fs::read_to_string(&p).ok();
                let content = arg("content");
                match std::fs::write(&p, &content) {
                    Ok(()) => ToolOutcome {
                        result: format!("wrote {}", p.display()),
                        card: Some(diff_card("write", &p, before.as_deref(), &content)),
                    },
                    Err(e) => ToolOutcome { result: format!("error writing {}: {e}", p.display()), card: None },
                }
            }
            Err(e) => ToolOutcome { result: format!("error: {e}"), card: None },
        },
        "file_edit" => match safe_path_mode(cwd, &arg("path"), mode) {
            Ok(p) => {
                let find = arg("find");
                match std::fs::read_to_string(&p) {
                    Ok(text) if !find.is_empty() && text.contains(&find) => {
                        let after = text.replacen(&find, &arg("replace"), 1);
                        match std::fs::write(&p, &after) {
                            Ok(()) => ToolOutcome {
                                result: format!("edited {}", p.display()),
                                card: Some(diff_card("edit", &p, Some(&text), &after)),
                            },
                            Err(e) => ToolOutcome { result: format!("error writing {}: {e}", p.display()), card: None },
                        }
                    }
                    Ok(_) => ToolOutcome { result: "error: find text not present in file".into(), card: None },
                    Err(e) => ToolOutcome { result: format!("error reading {}: {e}", p.display()), card: None },
                }
            }
            Err(e) => ToolOutcome { result: format!("error: {e}"), card: None },
        },
        other if other.starts_with("mcp__") => {
            let Some(tool) = mcp_tools.iter().find(|t| t.exposed_name() == other) else {
                return ToolOutcome { result: format!("error: unknown MCP tool {other}"), card: None };
            };
            let (server_id, tool_name, server_name) =
                (tool.server_id.clone(), tool.name.clone(), tool.server_name.clone());
            let Some(client) = mcp_clients.iter_mut().find(|c| c.server.id == server_id) else {
                return ToolOutcome { result: format!("error: MCP server {server_name} is not connected"), card: None };
            };
            let started = std::time::Instant::now();
            match client.call_tool(&tool_name, &call.args, Duration::from_secs(timeout_s.max(30))) {
                Ok(out) => ToolOutcome {
                    result: truncate(&out, 20_000),
                    card: Some(json!({ "role": "cmd",
                        "command": format!("MCP {server_name}: {tool_name}"),
                        "code": 0, "ms": started.elapsed().as_millis() as u64,
                        "output": truncate(&out, 20_000) })),
                },
                Err(e) => ToolOutcome { result: format!("error: {e}"), card: None },
            }
        }
        other => ToolOutcome { result: format!("error: unknown tool {other}"), card: None },
    }
}

/// Post-edit diff card (all modes; in Full-Access it appears after the fact
/// and never blocks). Carries a revert id: the before-content snapshot is
/// stored under <data_dir>/reverts/ so Revert works even after a restart.
fn diff_card(op: &str, path: &Path, before: Option<&str>, after: &str) -> Value {
    let id = format!("rev-{}-{}", now_ms(), path.to_string_lossy().len());
    let dir = portal_core::paths::data_dir().join("reverts");
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join(format!("{id}.json")),
        json!({ "path": path.to_string_lossy(), "before": before }).to_string());
    json!({ "role": "diff", "op": op, "path": path.to_string_lossy(),
            "lines": unified_diff_lines(before.unwrap_or(""), after),
            "state": "applied", "revertId": id })
}

/// Small LCS unified diff for the card (capped; huge files show head/tail).
pub fn unified_diff_lines(before: &str, after: &str) -> Vec<Value> {
    let a: Vec<&str> = before.lines().collect();
    let b: Vec<&str> = after.lines().collect();
    if a.len() > 400 || b.len() > 400 {
        let mut lines: Vec<Value> = a.iter().take(40).map(|l| json!({"t":"-","s":l})).collect();
        lines.extend(b.iter().take(60).map(|l| json!({"t":"+","s":l})));
        return lines;
    }
    // LCS table
    let mut dp = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            dp[i][j] = if a[i] == b[j] { dp[i + 1][j + 1] + 1 } else { dp[i + 1][j].max(dp[i][j + 1]) };
        }
    }
    let mut out: Vec<(char, &str)> = vec![];
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        if a[i] == b[j] { out.push((' ', a[i])); i += 1; j += 1; }
        else if dp[i + 1][j] >= dp[i][j + 1] { out.push(('-', a[i])); i += 1; }
        else { out.push(('+', b[j])); j += 1; }
    }
    while i < a.len() { out.push(('-', a[i])); i += 1; }
    while j < b.len() { out.push(('+', b[j])); j += 1; }
    // Keep changed lines plus 2 lines of context.
    let keep: Vec<bool> = (0..out.len()).map(|k| {
        out[k].0 != ' ' || (k.saturating_sub(2)..=(k + 2).min(out.len() - 1)).any(|n| out[n].0 != ' ')
    }).collect();
    let mut lines = vec![];
    let mut skipped = false;
    for (k, (t, s)) in out.iter().enumerate() {
        if keep[k] {
            if skipped { lines.push(json!({"t":"@","s":"@@ … @@ "})); skipped = false; }
            lines.push(json!({"t": t.to_string(), "s": s}));
        } else { skipped = true; }
    }
    if lines.len() > 200 { lines.truncate(200); }
    lines
}

/// Revert one agent edit from its diff card (restores before-content, or
/// deletes the file if the agent created it).
#[tauri::command]
pub fn diff_revert(revert_id: String) -> Result<String, String> {
    let safe: String = revert_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let file = portal_core::paths::data_dir().join("reverts").join(format!("{safe}.json"));
    let raw = std::fs::read_to_string(&file).map_err(|_| "revert snapshot is gone (already kept or reverted)".to_string())?;
    let v: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let path = v.get("path").and_then(|p| p.as_str()).ok_or("bad snapshot")?.to_string();
    match v.get("before") {
        Some(Value::String(before)) => {
            std::fs::write(&path, before).map_err(|e| e.to_string())?;
        }
        _ => { let _ = std::fs::remove_file(&path); }
    }
    let _ = std::fs::remove_file(&file);
    Ok(path)
}

/// Keep one agent edit: drop its revert snapshot.
#[tauri::command]
pub fn diff_keep(revert_id: String) -> bool {
    let safe: String = revert_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    std::fs::remove_file(portal_core::paths::data_dir().join("reverts").join(format!("{safe}.json"))).is_ok()
}

/// Diff lines for the write/edit approval card.
fn diff_lines(call: &ToolCall, cwd: &Path) -> Vec<Value> {
    let arg = |k: &str| call.args.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let mut lines = vec![];
    if call.name == "file_write" {
        if let Ok(p) = safe_path(cwd, &arg("path")) {
            if let Ok(old) = std::fs::read_to_string(&p) {
                for l in old.lines().take(40) { lines.push(json!({"t":"-","s":l})); }
            }
        }
        for l in arg("content").lines().take(60) { lines.push(json!({"t":"+","s":l})); }
    } else {
        for l in arg("find").lines() { lines.push(json!({"t":"-","s":l})); }
        for l in arg("replace").lines() { lines.push(json!({"t":"+","s":l})); }
    }
    lines
}

fn needs_approval(call: &ToolCall) -> bool {
    matches!(call.name.as_str(), "run_command" | "file_write" | "file_edit")
        || call.name.starts_with("mcp__")
}

/// Destructive / network / privilege patterns that always ask in
/// "Approve for me" mode.
pub fn is_unsafe(call: &ToolCall) -> bool {
    match call.name.as_str() {
        // MCP tool capabilities are unknown to us: always ask in Approve mode.
        name if name.starts_with("mcp__") => true,
        "file_write" | "file_edit" => true,
        "run_command" => {
            let cmd = call.args.get("command").and_then(|v| v.as_str()).unwrap_or_default().to_lowercase();
            const BAD: &[&str] = &["sudo", "rm ", "rm-", "rmdir", "mv ", "dd ", "mkfs", "shutdown",
                "reboot", "kill", "chmod", "chown", "curl", "wget", "ssh ", "scp ", "nc ", "netcat",
                "ftp", "| sh", "|sh", "| bash", "eval ", "exec ", "> /", "truncate", "diskutil",
                "launchctl", "systemctl", "brew install", "apt", "pip install", "npm install -g"];
            BAD.iter().any(|b| cmd.contains(b)) || cmd.trim_start().starts_with("rm")
                // D2-10 safety blocklist (portal-core): a match always asks
                // in Approve mode. Full-Access never reaches this check.
                || portal_core::safety::is_blocked(&cmd).is_some()
        }
        _ => false,
    }
}

/// Access modes: "ask" (approve every command/edit), "approve" (Approve
/// for me: auto-run safe, ask on unsafe), "full" (Full-Access: never ask).
/// Legacy "auto" maps to "full".
pub fn mode_needs_approval(mode: &str, call: &ToolCall) -> bool {
    if !needs_approval(call) { return false; }
    match mode {
        "full" | "auto" => false,
        "approve" => is_unsafe(call),
        _ => true,
    }
}

/// One Ollama /api/chat round. Streams visible text deltas (tool fences are
/// held back so the user never sees raw tool JSON), returns full reply +
/// native tool_calls.
#[allow(clippy::too_many_arguments)]
fn ollama_round(
    host: &str, model: &str, ctx: i64, history: &[Value], mcp_tools: &[crate::mcp::McpTool],
    on_event: &Channel<ChatEvent>, stop: &AtomicBool,
) -> Result<(String, Vec<Value>), String> {
    let (h, port, _) = parse_host(host);
    let body = json!({
        "model": model, "messages": history, "stream": true,
        "tools": tool_defs(mcp_tools), "options": { "num_ctx": ctx },
    }).to_string();
    let stream = http_request(&h, port, "POST", "/api/chat", Some(&body), Duration::from_secs(600))
        .map_err(|e| format!("Could not reach Ollama at {host} ({e}). Is it running? Settings → Agent & model can install/start it."))?;
    let mut reader = BufReader::new(stream);
    let (status, chunked, len) = read_headers(&mut reader)
        .map_err(|e| format!("Ollama connection failed: {e}"))?;
    if status != 200 {
        let mut buf = String::new();
        let _ = reader.read_to_string(&mut buf);
        // Older Ollama / model without tool support rejects `tools`: caller
        // retries without it (fenced protocol still works).
        return Err(format!("__status_{status}: {}", buf.trim()));
    }
    let mut reply = String::new();
    let mut native: Vec<Value> = vec![];
    let mut sent_visible = 0usize;
    let mut pending = String::new();
    let mut handle = |line: &str, reply: &mut String, native: &mut Vec<Value>, sent: &mut usize| {
        if let Ok(v) = serde_json::from_str::<Value>(line) {
            if let Some(calls) = v.pointer("/message/tool_calls").and_then(|c| c.as_array()) {
                native.extend(calls.iter().cloned());
            }
            if let Some(delta) = v.pointer("/message/content").and_then(|c| c.as_str()) {
                if !delta.is_empty() {
                    reply.push_str(delta);
                    // Hold back anything from the first tool/bash fence on.
                    let visible = visible_text(reply);
                    if visible.len() > *sent && visible.is_char_boundary(*sent) {
                        let _ = on_event.send(ChatEvent::Stream { delta: visible[*sent..].to_string() });
                        *sent = visible.len();
                    }
                }
            }
        }
    };
    let mut feed = |bytes: &[u8], reply: &mut String, native: &mut Vec<Value>, sent: &mut usize, pending: &mut String| {
        pending.push_str(&String::from_utf8_lossy(bytes));
        while let Some(i) = pending.find('\n') {
            let line: String = pending.drain(..=i).collect();
            handle(line.trim(), reply, native, sent);
        }
    };
    if chunked {
        let stop_ref = stop;
        let _ = read_chunked(&mut reader, &mut |bytes| {
            if !stop_ref.load(Ordering::SeqCst) {
                feed(bytes, &mut reply, &mut native, &mut sent_visible, &mut pending);
            }
        });
    } else {
        let mut limited = reader.take(len.unwrap_or(u64::MAX));
        let mut buf = [0u8; 8192];
        loop {
            if stop.load(Ordering::SeqCst) { break; }
            match limited.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => feed(&buf[..n], &mut reply, &mut native, &mut sent_visible, &mut pending),
            }
        }
    }
    if !pending.trim().is_empty() && !stop.load(Ordering::SeqCst) {
        handle(pending.trim(), &mut reply, &mut native, &mut sent_visible);
    }
    Ok((reply, native))
}

// ------------------------------------------------------------ cloud rounds

/// Extract a text delta from one SSE `data:` payload per provider.
/// Anthropic: content_block_delta/delta.text. Gemini: candidates parts.
/// Groq/OpenAI: choices delta content. `[DONE]` and keepalives -> None.
pub fn parse_sse_delta(provider: &str, data: &str) -> Option<String> {
    let data = data.trim();
    if data.is_empty() || data == "[DONE]" {
        return None;
    }
    let v: Value = serde_json::from_str(data).ok()?;
    match provider {
        "anthropic" => v.pointer("/delta/text").and_then(|t| t.as_str()).map(|s| s.to_string()),
        "gemini" => {
            let parts = v.pointer("/candidates/0/content/parts")?.as_array()?;
            let text: String = parts.iter()
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .collect();
            if text.is_empty() { None } else { Some(text) }
        }
        _ => v.pointer("/choices/0/delta/content").and_then(|t| t.as_str()).map(|s| s.to_string()),
    }
}

/// One streaming round against a cloud provider. Same contract as
/// ollama_round; tool use rides the fenced-JSON protocol (universal),
/// so native tool_calls are always empty here.
fn cloud_round(
    provider: &str, model: &str, history: &[Value],
    on_event: &Channel<ChatEvent>, stop: &AtomicBool,
) -> Result<(String, Vec<Value>), String> {
    let label = crate::providers::provider_label(provider);
    let key = crate::providers::get_key(provider).ok_or_else(|| format!(
        "No {label} API key saved. Add one in Settings → Agent & model → Cloud API keys."))?;
    let system = history.iter()
        .find(|m| m.get("role").and_then(|r| r.as_str()) == Some("system"))
        .and_then(|m| m.get("content")).and_then(|c| c.as_str())
        .unwrap_or_default().to_string();
    let turns: Vec<&Value> = history.iter()
        .filter(|m| m.get("role").and_then(|r| r.as_str()) != Some("system"))
        .collect();
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(600))
        .build();
    let resp = match provider {
        "anthropic" => {
            let messages: Vec<Value> = turns.iter().map(|m| json!({
                "role": m.get("role").and_then(|r| r.as_str()).unwrap_or("user"),
                "content": m.get("content").and_then(|c| c.as_str()).unwrap_or_default(),
            })).collect();
            agent.post("https://api.anthropic.com/v1/messages")
                .set("x-api-key", &key)
                .set("anthropic-version", "2023-06-01")
                .send_json(json!({ "model": model, "max_tokens": 8192, "stream": true,
                                   "system": system, "messages": messages }))
        }
        "gemini" => {
            let contents: Vec<Value> = turns.iter().map(|m| json!({
                "role": if m.get("role").and_then(|r| r.as_str()) == Some("assistant") { "model" } else { "user" },
                "parts": [{ "text": m.get("content").and_then(|c| c.as_str()).unwrap_or_default() }],
            })).collect();
            agent.post(&format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse&key={key}"))
                .send_json(json!({ "systemInstruction": { "parts": [{ "text": system }] },
                                   "contents": contents }))
        }
        "groq" | "openai" => {
            let url = if provider == "groq" {
                "https://api.groq.com/openai/v1/chat/completions"
            } else {
                "https://api.openai.com/v1/chat/completions"
            };
            agent.post(url)
                .set("authorization", &format!("Bearer {key}"))
                .send_json(json!({ "model": model, "stream": true, "messages": history }))
        }
        _ => return Err(format!("unknown provider: {provider}")),
    };
    let resp = match resp {
        Ok(r) => r,
        Err(ureq::Error::Status(code, r)) => {
            let body = r.into_string().unwrap_or_default();
            let detail = serde_json::from_str::<Value>(&body).ok()
                .and_then(|v| v.pointer("/error/message").and_then(|m| m.as_str()).map(|s| s.to_string()))
                .unwrap_or_else(|| truncate(body.trim(), 300));
            return Err(format!("{label} returned HTTP {code}: {detail}"));
        }
        Err(e) => return Err(format!("Could not reach {label}: {e}")),
    };
    let mut reader = BufReader::new(resp.into_reader());
    let mut reply = String::new();
    let mut sent_visible = 0usize;
    let mut line = String::new();
    loop {
        if stop.load(Ordering::SeqCst) { break; }
        line.clear();
        match std::io::BufRead::read_line(&mut reader, &mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let Some(data) = line.trim().strip_prefix("data:") else { continue };
                if let Some(delta) = parse_sse_delta(provider, data) {
                    reply.push_str(&delta);
                    let visible = visible_text(&reply);
                    if visible.len() > sent_visible && visible.is_char_boundary(sent_visible) {
                        let _ = on_event.send(ChatEvent::Stream { delta: visible[sent_visible..].to_string() });
                        sent_visible = visible.len();
                    }
                }
            }
        }
    }
    Ok((reply, vec![]))
}

/// Starts a turn on a worker thread; events stream on `on_event`.
/// Agent loop: model reply -> tool calls (native, fenced, or ```bash) ->
/// approval card when Ask-first -> execute -> result back to model, until a
/// plain-text final answer or settings.max_steps. Final reply and cmd cards
/// are persisted.
#[tauri::command]
pub fn chat_send(
    state: State<'_, AppState>,
    chat_id: String,
    text: String,
    attachments: Option<Vec<ChatAttachment>>,
    on_event: Channel<ChatEvent>,
) -> Result<(), String> {
    let mut chat = read_chat(&chat_id).ok_or_else(|| format!("unknown chat: {chat_id}"))?;
    let (host, model, ctx, instructions, cwd, max_steps, timeout_s, auto_mode) = {
        let s = state.settings.lock().unwrap();
        let mode = s.extra.get("autoMode").and_then(|v| v.as_str()).unwrap_or("ask").to_string();
        (s.host.clone(), s.model.clone(), s.ctx, s.instructions.clone(),
         expand_home(&s.start_dir), s.max_steps.clamp(1, 30) as usize,
         s.timeout.clamp(5, 3600) as u64, mode)
    };
    let mut user_text = text.clone();
    if let Some(atts) = &attachments {
        for a in atts {
            match &a.data {
                Some(data) if !data.is_empty() => user_text.push_str(&format!(
                    "\n[attachment: {}]\n```\n{}\n```", a.name, truncate(data, 30000))),
                _ => user_text.push_str(&format!("\n[attachment: {}]", a.name)),
            }
        }
    }
    chat.messages.push(json!({ "role": "user", "text": text }));
    chat.updated_at = now_ms();
    write_chat(&chat)?;

    let system = format!("{instructions}{TOOL_PROTOCOL}{}{}\nWorking directory: {}",
        access_prompt(&auto_mode), crate::skills::skills_prompt(), cwd.display());
    let mut history = vec![json!({ "role": "system", "content": system })];
    for m in &chat.messages {
        let role = match m.get("role").and_then(|r| r.as_str()) {
            Some("ai") => "assistant",
            Some("user") => "user",
            Some("cmd") => {
                let cmd = m.get("command").and_then(|t| t.as_str()).unwrap_or_default();
                let out = m.get("output").and_then(|t| t.as_str()).unwrap_or_default();
                history.push(json!({ "role": "user", "content": format!("[tool result] $ {cmd}\n{}", truncate(out, 4000)) }));
                continue;
            }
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
    let decisions = state.tool_decisions.clone();
    let remembered = state.tool_remembered.clone();

    std::thread::spawn(move || {
        let persist = |msg: Value| {
            if let Some(mut c) = read_chat(&chat_id) {
                c.messages.push(msg);
                c.updated_at = now_ms();
                let _ = write_chat(&c);
            }
        };
        // MCP: connect enabled servers for this turn; tools join the loop.
        let (mut mcp_clients, mcp_tools, mcp_errors) = crate::mcp::connect_enabled(&cwd);
        for e in &mcp_errors {
            let _ = on_event.send(ChatEvent::Error { message: format!("MCP: {e}") });
        }
        if !mcp_tools.is_empty() {
            let listing = mcp_tools.iter().map(|t| format!(
                "- {} (MCP server {}): {} arguments: {}",
                t.exposed_name(), t.server_name, t.description,
                t.input_schema.get("properties").cloned().unwrap_or(json!({}))))
                .collect::<Vec<_>>().join("\n");
            if let Some(sys) = history.first_mut() {
                if let Some(content) = sys.get("content").and_then(|c| c.as_str()) {
                    let updated = format!("{content}\n\nMCP TOOLS — call them with the same ```tool fenced JSON (name + arguments):\n{listing}");
                    sys["content"] = json!(updated);
                }
            }
        }
        let mut final_reply = String::new();
        let mut nudges = 0usize;
        let mut error: Option<String> = None;

        'rounds: for round in 0..max_steps {
            if stop.load(Ordering::SeqCst) { break; }
            let (provider, provider_model) = crate::providers::split_model(&model);
            let round_result = if provider == "ollama" {
                ollama_round(&host, &model, ctx, &history, &mcp_tools, &on_event, &stop)
            } else {
                cloud_round(provider, provider_model, &history, &on_event, &stop)
            };
            let (reply, native) = match round_result {
                Ok(v) => v,
                Err(e) => { error = Some(e.replace("__status_", "Ollama returned ")); break; }
            };
            if stop.load(Ordering::SeqCst) {
                final_reply = visible_text(&reply);
                break;
            }
            let calls = parse_tool_calls(&reply, &native);
            let visible = visible_text(&reply);
            if calls.is_empty() {
                // Full-Access: a permission-asking / can't-access reply is a
                // model failure, not a final answer — push it to act.
                if matches!(auto_mode.as_str(), "full" | "auto") && asks_permission(&visible) && nudges < 2 {
                    nudges += 1;
                    history.push(json!({ "role": "assistant", "content": visible }));
                    history.push(json!({ "role": "user", "content":
                        "[system] Full-Access is on: you already have unrestricted permission and filesystem access. Do not ask, do not claim a folder is outside the working directory. Execute the user's request now with a tool call." }));
                    continue;
                }
                final_reply = visible;
                break;
            }
            if !visible.is_empty() {
                history.push(json!({ "role": "assistant", "content": visible }));
            }
            for call in &calls {
                if stop.load(Ordering::SeqCst) { break 'rounds; }
                let label = match call.name.as_str() {
                    "run_command" => call.args.get("command").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
                    name if name.starts_with("mcp__") => format!("{name} {}", call.args),
                    _ => format!("{} {}", call.name, call.args.get("path").and_then(|v| v.as_str()).unwrap_or_default()),
                };
                let approved = if !mode_needs_approval(&auto_mode, call)
                    || remembered.lock().unwrap().contains(&call.name) {
                    true
                } else {
                    let id = format!("tool-{}-{}-{}", now_ms(), round, label.len());
                    let (tx, rx): (Sender<(bool, bool)>, Receiver<(bool, bool)>) = channel();
                    decisions.lock().unwrap().insert(id.clone(), tx);
                    let event = if call.name == "run_command" || call.name.starts_with("mcp__") {
                        ChatEvent::Approval { id: id.clone(), kind: "command".into(),
                            command: Some(label.clone()), path: None, lines: None }
                    } else {
                        ChatEvent::Approval { id: id.clone(),
                            kind: if call.name == "file_write" { "write".into() } else { "edit".into() },
                            command: None,
                            path: Some(call.args.get("path").and_then(|v| v.as_str()).unwrap_or_default().to_string()),
                            lines: Some(diff_lines(call, &cwd)) }
                    };
                    let _ = on_event.send(event);
                    // Wait for Run/Deny; stop button also breaks the wait.
                    let mut decision = None;
                    while decision.is_none() {
                        match rx.recv_timeout(Duration::from_millis(200)) {
                            Ok(d) => decision = Some(d),
                            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                                if stop.load(Ordering::SeqCst) { decision = Some((false, false)); }
                            }
                            Err(_) => decision = Some((false, false)),
                        }
                    }
                    decisions.lock().unwrap().remove(&id);
                    let (yes, remember) = decision.unwrap();
                    if yes && remember {
                        remembered.lock().unwrap().insert(call.name.clone());
                    }
                    yes
                };
                if !approved {
                    history.push(json!({ "role": "user",
                        "content": format!("[tool result] user denied: {label}. Do not retry it; explain or ask instead.") }));
                    continue;
                }
                let _ = on_event.send(ChatEvent::Running { command: Some(label.clone()) });
                let outcome = execute_tool(call, &cwd, timeout_s, &stop, &auto_mode, &mut mcp_clients, &mcp_tools);
                let _ = on_event.send(ChatEvent::Running { command: None });
                if let Some(card) = outcome.card {
                    persist(card.clone());
                    let _ = on_event.send(ChatEvent::Message { message: card });
                }
                history.push(json!({ "role": "user",
                    "content": format!("[tool result] {label}\n{}", truncate(&outcome.result, 12000)) }));
            }
            if round == max_steps - 1 {
                error = Some(format!("Stopped after {max_steps} tool steps (Settings → Agent & model → max steps)."));
            }
        }

        if !final_reply.is_empty() {
            let msg = json!({ "role": "ai", "text": final_reply });
            persist(msg.clone());
            let _ = on_event.send(ChatEvent::Message { message: msg });
        } else if error.is_none() && !stop.load(Ordering::SeqCst) {
            error = Some(format!("{model} returned no reply. Local model pulled / cloud key valid?"));
        }
        if let Some(message) = error {
            let _ = on_event.send(ChatEvent::Error { message });
        }
        let _ = on_event.send(ChatEvent::Done);
        stops.lock().unwrap().remove(&chat_id);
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

/// Approval card decision: wakes the agent loop waiting on this tool id.
/// `remember` (Always run) auto-approves that tool kind for the session.
#[tauri::command]
pub fn tool_decide(state: State<'_, AppState>, id: String, decision: String, remember: Option<bool>) {
    if let Some(tx) = state.tool_decisions.lock().unwrap().remove(&id) {
        let _ = tx.send((decision == "approve", remember.unwrap_or(false)));
    }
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
    AutoSettings { mode: match mode { "approve" => "approve".into(), "full" | "auto" => "full".into(), _ => "ask".into() } }
}

#[tauri::command]
pub fn auto_set(state: State<'_, AppState>, mode: String) -> Result<AutoSettings, String> {
    let mode = match mode.as_str() { "approve" => "approve", "full" | "auto" => "full", _ => "ask" };
    let mut s = state.settings.lock().unwrap();
    s.extra.insert("autoMode".into(), json!(mode));
    s.save(&portal_core::paths::settings_file()).map_err(|e| e.to_string())?;
    Ok(AutoSettings { mode: mode.into() })
}

pub type ChatStops = Arc<std::sync::Mutex<HashMap<String, Arc<AtomicBool>>>>;
/// Pending approval cards: tool id -> (approved, remember) sender.
pub type ToolDecisions = Arc<std::sync::Mutex<HashMap<String, Sender<(bool, bool)>>>>;
/// Tool kinds the user chose "Always run" for this session.
pub type ToolRemembered = Arc<std::sync::Mutex<std::collections::HashSet<String>>>;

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

    #[test]
    fn parses_fenced_tool_json() {
        let calls = parse_tool_calls("```tool\n{\"name\":\"run_command\",\"command\":\"ls ~/Documents/*.blend\"}\n```", &[]);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].name, "run_command");
        assert_eq!(calls[0].args["command"], "ls ~/Documents/*.blend");
    }

    #[test]
    fn parses_plain_bash_block_as_command() {
        let reply = "Run this:\n```bash\ncd ~/Documents\nls -a *.blend\n```";
        let calls = parse_tool_calls(reply, &[]);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].args["command"], "cd ~/Documents\nls -a *.blend");
        assert_eq!(visible_text(reply), "Run this:");
    }

    #[test]
    fn parses_native_tool_calls() {
        let native = vec![json!({"function":{"name":"file_list","arguments":{"path":"Documents"}}})];
        let calls = parse_tool_calls("", &native);
        assert_eq!(calls[0].name, "file_list");
        assert_eq!(calls[0].args["path"], "Documents");
    }

    #[test]
    fn plain_reply_has_no_calls() {
        assert!(parse_tool_calls("Hello! How can I help?", &[]).is_empty());
    }

    #[test]
    fn safe_path_blocks_secrets_and_escape() {
        let cwd = Path::new("/home/sam");
        assert!(safe_path(cwd, ".env").is_err());
        assert!(safe_path(cwd, "../../etc/passwd").is_err());
        assert!(safe_path(cwd, "Documents/a.blend").is_ok());
    }

    #[test]
    fn access_modes_gate_approval() {
        let safe = ToolCall { name: "run_command".into(), args: json!({"command":"ls ~/Documents"}) };
        let bad = ToolCall { name: "run_command".into(), args: json!({"command":"sudo rm -rf /tmp/x"}) };
        let net = ToolCall { name: "run_command".into(), args: json!({"command":"curl https://example.com"}) };
        assert!(mode_needs_approval("ask", &safe));
        assert!(!mode_needs_approval("approve", &safe));
        assert!(mode_needs_approval("approve", &bad));
        assert!(mode_needs_approval("approve", &net));
        assert!(!mode_needs_approval("full", &bad));
    }

    #[test]
    fn full_access_paths_unrestricted_but_secrets_refused() {
        let cwd = Path::new("/home/sam");
        // Sam's case: Documents under home, plus truly outside home.
        assert!(safe_path_mode(cwd, "~/Documents/sensr1MK4.blend", "full").is_ok());
        assert!(safe_path_mode(cwd, "/etc/hosts", "full").is_ok());
        assert!(safe_path_mode(cwd, "/etc/hosts", "approve").is_err());
        assert!(safe_path_mode(cwd, "/etc/hosts", "ask").is_err());
        assert!(safe_path_mode(cwd, "~/.ssh/id_rsa", "full").is_err());
        assert!(safe_path_mode(cwd, ".env", "full").is_err());
    }

    #[test]
    fn full_access_prompt_and_permission_detection() {
        assert!(access_prompt("full").contains("NEVER ask"));
        assert!(access_prompt("ask").contains("approval card"));
        assert!(asks_permission("Can you please confirm if it's okay for me to proceed?"));
        assert!(asks_permission("I am unable to access the required folder as it is outside the working directory."));
        assert!(!asks_permission("Zipped both files into blends.zip."));
    }

    #[test]
    fn sse_deltas_per_provider() {
        assert_eq!(parse_sse_delta("anthropic",
            r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}"#).as_deref(), Some("hi"));
        assert_eq!(parse_sse_delta("gemini",
            r#"{"candidates":[{"content":{"parts":[{"text":"a"},{"text":"b"}]}}]}"#).as_deref(), Some("ab"));
        assert_eq!(parse_sse_delta("groq",
            r#"{"choices":[{"delta":{"content":"yo"}}]}"#).as_deref(), Some("yo"));
        assert_eq!(parse_sse_delta("openai",
            r#"{"choices":[{"delta":{"content":"yo"}}]}"#).as_deref(), Some("yo"));
        assert_eq!(parse_sse_delta("openai", "[DONE]"), None);
        assert_eq!(parse_sse_delta("anthropic", r#"{"type":"ping"}"#), None);
        assert_eq!(parse_sse_delta("gemini", "not json"), None);
    }

    #[test]
    fn shell_executes_and_captures() {
        let stop = AtomicBool::new(false);
        let out = run_shell("echo hello-pt", Path::new("/tmp"), 10, &stop);
        assert!(out.result.contains("exit code: 0"));
        assert!(out.result.contains("hello-pt"));
        assert_eq!(out.card.unwrap()["role"], "cmd");
    }
}
