//! MCP (Model Context Protocol) client + library.
//!
//! Servers are configured in Settings (stdio command or streamable-HTTP URL),
//! persisted in `<data_dir>/mcp-servers.json` (0600 on Unix; env values are
//! secrets — never returned to the UI, only key names + presence). Enabled
//! servers connect at the start of an agent turn, their tools join the agent
//! tool loop as `mcp__<server>__<tool>`, and approval follows the access mode
//! (Ask: every call asks; Approve-for-me: MCP calls ask, capabilities are
//! unknown; Full-Access: never asks).
//!
//! The library catalog below is curated from each project's own repo/docs
//! (verified 2026-12-31). Install writes a real server entry; entries that
//! need a key prompt for it (masked) and store it in env/headers.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub id: String,
    pub name: String,
    /// "stdio" | "http"
    pub transport: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Catalog id it was installed from, if any.
    #[serde(default)]
    pub source: String,
}
fn default_true() -> bool { true }

fn store_file() -> PathBuf { portal_core::paths::data_dir().join("mcp-servers.json") }

pub fn load_servers() -> Vec<McpServer> {
    std::fs::read_to_string(store_file())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_servers(servers: &[McpServer]) -> Result<(), String> {
    let dir = portal_core::paths::data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = store_file();
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(servers).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// UI view: env/header VALUES never leave Rust.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerView {
    pub id: String,
    pub name: String,
    pub transport: String,
    pub command: String,
    pub args: Vec<String>,
    pub env_keys: Vec<String>,
    pub url: String,
    pub header_keys: Vec<String>,
    pub enabled: bool,
    pub source: String,
}
impl From<&McpServer> for McpServerView {
    fn from(s: &McpServer) -> Self {
        Self {
            id: s.id.clone(), name: s.name.clone(), transport: s.transport.clone(),
            command: s.command.clone(), args: s.args.clone(),
            env_keys: s.env.keys().cloned().collect(), url: s.url.clone(),
            header_keys: s.headers.keys().cloned().collect(),
            enabled: s.enabled, source: s.source.clone(),
        }
    }
}

pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() { out.push(c.to_ascii_lowercase()); }
        else if !out.ends_with('-') && !out.is_empty() { out.push('-'); }
    }
    out.trim_matches('-').to_string()
}

#[tauri::command]
pub fn mcp_list() -> Vec<McpServerView> {
    load_servers().iter().map(McpServerView::from).collect()
}

/// Save (create or replace by id). Env/header entries sent with an empty
/// value keep the stored secret, so editing a server never wipes its keys.
#[tauri::command]
pub fn mcp_save(server: McpServer) -> Result<Vec<McpServerView>, String> {
    let mut server = server;
    if server.name.trim().is_empty() { return Err("server name is empty".into()); }
    if server.id.trim().is_empty() { server.id = slugify(&server.name); }
    if server.id.is_empty() { return Err("server name needs letters or numbers".into()); }
    match server.transport.as_str() {
        "stdio" if server.command.trim().is_empty() => return Err("stdio server needs a command".into()),
        "http" if !server.url.starts_with("http") => return Err("HTTP server needs an http(s) URL".into()),
        "stdio" | "http" => {}
        other => return Err(format!("unknown transport: {other}")),
    }
    let mut servers = load_servers();
    if let Some(old) = servers.iter().find(|s| s.id == server.id) {
        for (k, v) in server.env.iter_mut() {
            if v.is_empty() { if let Some(prev) = old.env.get(k) { *v = prev.clone(); } }
        }
        for (k, v) in server.headers.iter_mut() {
            if v.is_empty() { if let Some(prev) = old.headers.get(k) { *v = prev.clone(); } }
        }
        // Keys the UI listed but sent no value for stay; keys it dropped go.
    }
    servers.retain(|s| s.id != server.id);
    servers.push(server);
    save_servers(&servers)?;
    Ok(servers.iter().map(McpServerView::from).collect())
}

#[tauri::command]
pub fn mcp_remove(id: String) -> Result<Vec<McpServerView>, String> {
    let mut servers = load_servers();
    servers.retain(|s| s.id != id);
    save_servers(&servers)?;
    Ok(servers.iter().map(McpServerView::from).collect())
}

#[tauri::command]
pub fn mcp_toggle(id: String, enabled: bool) -> Result<Vec<McpServerView>, String> {
    let mut servers = load_servers();
    for s in servers.iter_mut() { if s.id == id { s.enabled = enabled; } }
    save_servers(&servers)?;
    Ok(servers.iter().map(McpServerView::from).collect())
}

// ------------------------------------------------------------------- client

#[derive(Debug, Clone)]
pub struct McpTool {
    pub server_id: String,
    pub server_name: String,
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}
impl McpTool {
    /// Name the model sees. Server/tool names are sanitized to [a-z0-9_].
    pub fn exposed_name(&self) -> String {
        let clean = |s: &str| s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' { c.to_ascii_lowercase() } else { '_' }).collect::<String>();
        format!("mcp__{}__{}", clean(&self.server_id), clean(&self.name))
    }
}

enum Transport {
    Stdio {
        child: std::process::Child,
        stdin: std::process::ChildStdin,
        lines: Receiver<String>,
    },
    Http {
        url: String,
        headers: BTreeMap<String, String>,
        session: Option<String>,
    },
}

pub struct McpClient {
    pub server: McpServer,
    transport: Transport,
    next_id: u64,
}

const PROTOCOL_VERSION: &str = "2025-03-26";

impl McpClient {
    pub fn connect(server: McpServer, cwd: &std::path::Path) -> Result<Self, String> {
        let transport = if server.transport == "http" {
            Transport::Http { url: server.url.clone(), headers: server.headers.clone(), session: None }
        } else {
            // Windows: npx/uvx are .cmd shims; run through cmd /c like every
            // MCP host's documented Windows config does.
            let mut cmd = if cfg!(windows) {
                let mut c = std::process::Command::new("cmd");
                c.arg("/c").arg(&server.command).args(&server.args);
                c
            } else {
                let mut c = std::process::Command::new(&server.command);
                c.args(&server.args);
                c
            };
            let mut child = cmd
                .current_dir(cwd)
                .envs(&server.env)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .map_err(|e| format!("{}: could not start `{}` ({e}). Is it installed and on PATH?", server.name, server.command))?;
            let stdin = child.stdin.take().ok_or("no stdin")?;
            let stdout = child.stdout.take().ok_or("no stdout")?;
            let (tx, rx) = channel::<String>();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => { if tx.send(line.trim().to_string()).is_err() { break; } }
                    }
                }
            });
            Transport::Stdio { child, stdin, lines: rx }
        };
        let mut client = McpClient { server, transport, next_id: 0 };
        let init = client.request("initialize", json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": { "name": "Portal Terminal", "version": env!("CARGO_PKG_VERSION") },
        }), Duration::from_secs(60))?;
        if init.get("error").is_some() {
            return Err(format!("{}: initialize failed: {}", client.server.name, init["error"]));
        }
        client.notify("notifications/initialized", json!({}));
        Ok(client)
    }

    fn notify(&mut self, method: &str, params: Value) {
        let msg = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        match &mut self.transport {
            Transport::Stdio { stdin, .. } => {
                let _ = writeln!(stdin, "{msg}");
                let _ = stdin.flush();
            }
            Transport::Http { .. } => { let _ = self.http_post(&msg, Duration::from_secs(15)); }
        }
    }

    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        let msg = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        match &mut self.transport {
            Transport::Stdio { stdin, lines, .. } => {
                writeln!(stdin, "{msg}").map_err(|e| format!("{}: write failed ({e})", self.server.name))?;
                stdin.flush().map_err(|e| e.to_string())?;
                let deadline = std::time::Instant::now() + timeout;
                loop {
                    let remain = deadline.saturating_duration_since(std::time::Instant::now());
                    if remain.is_zero() {
                        return Err(format!("{}: timed out waiting for {method}", self.server.name));
                    }
                    match lines.recv_timeout(remain) {
                        Ok(line) => {
                            if line.is_empty() { continue; }
                            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                            if v.get("id").and_then(|i| i.as_u64()) == Some(id) {
                                if let Some(err) = v.get("error") {
                                    return Err(format!("{}: {method} error: {}", self.server.name,
                                        err.get("message").and_then(|m| m.as_str()).unwrap_or("unknown")));
                                }
                                return Ok(v.get("result").cloned().unwrap_or(json!({})));
                            }
                            // Server-initiated request/notification: ignore
                            // (roots/sampling unsupported; servers cope).
                        }
                        Err(_) => return Err(format!("{}: server exited or timed out on {method}", self.server.name)),
                    }
                }
            }
            Transport::Http { .. } => {
                let v = self.http_post(&msg, timeout)?;
                if let Some(err) = v.get("error") {
                    return Err(format!("{}: {method} error: {}", self.server.name,
                        err.get("message").and_then(|m| m.as_str()).unwrap_or("unknown")));
                }
                Ok(v.get("result").cloned().unwrap_or(json!({})))
            }
        }
    }

    fn http_post(&mut self, msg: &Value, timeout: Duration) -> Result<Value, String> {
        let (url, headers, session) = match &self.transport {
            Transport::Http { url, headers, session } => (url.clone(), headers.clone(), session.clone()),
            _ => unreachable!(),
        };
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(timeout)
            .build();
        let mut req = agent.post(&url)
            .set("content-type", "application/json")
            .set("accept", "application/json, text/event-stream")
            .set("mcp-protocol-version", PROTOCOL_VERSION);
        for (k, v) in &headers { req = req.set(k, v); }
        if let Some(s) = &session { req = req.set("mcp-session-id", s); }
        let resp = req.send_json(msg.clone());
        let resp = match resp {
            Ok(r) => r,
            Err(ureq::Error::Status(code, r)) => {
                let body = r.into_string().unwrap_or_default();
                let hint = if code == 401 || code == 403 {
                    " — it needs sign-in/OAuth or an API key header (Settings → MCP servers)"
                } else { "" };
                return Err(format!("{}: HTTP {code}{hint}: {}", self.server.name,
                    body.chars().take(200).collect::<String>()));
            }
            Err(e) => return Err(format!("{}: could not reach {url} ({e})", self.server.name)),
        };
        if let Some(s) = resp.header("mcp-session-id") {
            if let Transport::Http { session, .. } = &mut self.transport {
                *session = Some(s.to_string());
            }
        }
        let mut body = String::new();
        resp.into_reader().take(4_000_000).read_to_string(&mut body)
            .map_err(|e| e.to_string())?;
        parse_http_body(&body).ok_or_else(|| format!("{}: empty/unparseable MCP response", self.server.name))
    }

    pub fn list_tools(&mut self) -> Result<Vec<McpTool>, String> {
        let result = self.request("tools/list", json!({}), Duration::from_secs(60))?;
        Ok(parse_tools(&self.server, &result))
    }

    pub fn call_tool(&mut self, name: &str, args: &Value, timeout: Duration) -> Result<String, String> {
        let result = self.request("tools/call", json!({ "name": name, "arguments": args }), timeout)?;
        Ok(format_tool_result(&result))
    }
}

impl Drop for McpClient {
    fn drop(&mut self) {
        if let Transport::Stdio { child, .. } = &mut self.transport {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Streamable-HTTP body: plain JSON, or SSE `data:` lines (take the last
/// JSON-RPC response with an id).
pub fn parse_http_body(body: &str) -> Option<Value> {
    let trimmed = body.trim();
    if trimmed.is_empty() { return None; }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) { return Some(v); }
    let mut found = None;
    for line in body.lines() {
        if let Some(data) = line.trim().strip_prefix("data:") {
            if let Ok(v) = serde_json::from_str::<Value>(data.trim()) {
                if v.get("id").is_some() { found = Some(v); }
            }
        }
    }
    found
}

pub fn parse_tools(server: &McpServer, result: &Value) -> Vec<McpTool> {
    result.get("tools").and_then(|t| t.as_array()).map(|tools| {
        tools.iter().filter_map(|t| {
            let name = t.get("name")?.as_str()?.to_string();
            Some(McpTool {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name,
                description: t.get("description").and_then(|d| d.as_str()).unwrap_or_default().to_string(),
                input_schema: t.get("inputSchema").cloned().unwrap_or(json!({"type":"object","properties":{}})),
            })
        }).collect()
    }).unwrap_or_default()
}

pub fn format_tool_result(result: &Value) -> String {
    let mut parts: Vec<String> = vec![];
    if let Some(content) = result.get("content").and_then(|c| c.as_array()) {
        for item in content {
            match item.get("type").and_then(|t| t.as_str()) {
                Some("text") => parts.push(item.get("text").and_then(|t| t.as_str()).unwrap_or_default().to_string()),
                Some("image") => parts.push("[image result]".into()),
                Some("resource") => {
                    if let Some(text) = item.pointer("/resource/text").and_then(|t| t.as_str()) {
                        parts.push(text.to_string());
                    } else {
                        parts.push("[resource result]".into());
                    }
                }
                _ => parts.push(item.to_string()),
            }
        }
    }
    if parts.is_empty() {
        if let Some(sc) = result.get("structuredContent") { parts.push(sc.to_string()); }
    }
    let mut out = if parts.is_empty() { result.to_string() } else { parts.join("\n") };
    if result.get("isError").and_then(|v| v.as_bool()) == Some(true) {
        out = format!("tool error: {out}");
    }
    out
}

/// Connect every enabled server; failures are reported, never fatal.
pub fn connect_enabled(cwd: &std::path::Path) -> (Vec<McpClient>, Vec<McpTool>, Vec<String>) {
    let mut clients = vec![];
    let mut tools = vec![];
    let mut errors = vec![];
    for server in load_servers().into_iter().filter(|s| s.enabled) {
        match McpClient::connect(server, cwd) {
            Ok(mut client) => match client.list_tools() {
                Ok(mut t) => { tools.append(&mut t); clients.push(client); }
                Err(e) => errors.push(e),
            },
            Err(e) => errors.push(e),
        }
    }
    (clients, tools, errors)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTestResult {
    pub ok: bool,
    pub message: String,
    pub tools: Vec<String>,
}

#[tauri::command]
pub fn mcp_test(id: String) -> McpTestResult {
    let Some(server) = load_servers().into_iter().find(|s| s.id == id) else {
        return McpTestResult { ok: false, message: format!("unknown server: {id}"), tools: vec![] };
    };
    let cwd = portal_core::paths::home_dir();
    match McpClient::connect(server, &cwd) {
        Ok(mut client) => match client.list_tools() {
            Ok(tools) => McpTestResult {
                ok: true,
                message: format!("Connected — {} tool(s) available to the agent.", tools.len()),
                tools: tools.iter().map(|t| t.name.clone()).collect(),
            },
            Err(e) => McpTestResult { ok: false, message: e, tools: vec![] },
        },
        Err(e) => McpTestResult { ok: false, message: e, tools: vec![] },
    }
}

// ------------------------------------------------------------------ catalog

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub repo: String,
    pub transport: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    /// Env vars / headers to prompt for at install: (key, label, required, is_header).
    pub prompts: Vec<CatalogPrompt>,
    /// Argument placeholder replaced at install (e.g. allowed folder).
    pub arg_prompt: Option<CatalogPrompt>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPrompt {
    pub key: String,
    pub label: String,
    pub required: bool,
    pub is_header: bool,
}

fn p(key: &str, label: &str, required: bool) -> CatalogPrompt {
    CatalogPrompt { key: key.into(), label: label.into(), required, is_header: false }
}
fn h(key: &str, label: &str, required: bool) -> CatalogPrompt {
    CatalogPrompt { key: key.into(), label: label.into(), required, is_header: true }
}
#[allow(clippy::too_many_arguments)]
fn stdio(id: &str, name: &str, desc: &str, cat: &str, repo: &str, command: &str, args: &[&str], prompts: Vec<CatalogPrompt>, note: &str) -> CatalogEntry {
    CatalogEntry {
        id: id.into(), name: name.into(), description: desc.into(), category: cat.into(),
        repo: repo.into(), transport: "stdio".into(), command: command.into(),
        args: args.iter().map(|s| s.to_string()).collect(), url: String::new(),
        prompts, arg_prompt: None, note: note.into(),
    }
}
fn http(id: &str, name: &str, desc: &str, cat: &str, repo: &str, url: &str, prompts: Vec<CatalogPrompt>, note: &str) -> CatalogEntry {
    CatalogEntry {
        id: id.into(), name: name.into(), description: desc.into(), category: cat.into(),
        repo: repo.into(), transport: "http".into(), command: String::new(), args: vec![],
        url: url.into(), prompts, arg_prompt: None, note: note.into(),
    }
}

/// Popular MCP servers, install commands from each project's own docs
/// (checked 2026-12-31). Stars move too fast to bake in honestly; the repo
/// link is the source of truth.
pub fn catalog() -> Vec<CatalogEntry> {
    let mut filesystem = stdio("filesystem", "Filesystem",
        "Read, write, search and move files — only inside folders you allow.",
        "Files", "https://github.com/modelcontextprotocol/servers",
        "npx", &["-y", "@modelcontextprotocol/server-filesystem", "{folder}"], vec![],
        "Needs Node.js. The folder you pick is the only place it can touch.");
    filesystem.arg_prompt = Some(p("folder", "Allowed folder (absolute path)", true));
    let mut git = stdio("git", "Git",
        "Status, diffs, log and commits for a local repository.",
        "Code", "https://github.com/modelcontextprotocol/servers",
        "uvx", &["mcp-server-git", "--repository", "{folder}"], vec![],
        "Needs uv (uvx). Point it at one repo.");
    git.arg_prompt = Some(p("folder", "Repository folder (absolute path)", true));
    vec![
        filesystem, git,
        stdio("memory", "Memory",
            "Persistent knowledge-graph memory across chats, stored locally.",
            "Memory", "https://github.com/modelcontextprotocol/servers",
            "npx", &["-y", "@modelcontextprotocol/server-memory"], vec![], "Needs Node.js."),
        stdio("sequential-thinking", "Sequential Thinking",
            "Structured step-by-step reasoning with revision and branching.",
            "Reasoning", "https://github.com/modelcontextprotocol/servers",
            "npx", &["-y", "@modelcontextprotocol/server-sequential-thinking"], vec![], "Needs Node.js."),
        stdio("fetch", "Fetch",
            "Fetch a URL and convert it to clean markdown for the model.",
            "Web", "https://github.com/modelcontextprotocol/servers",
            "uvx", &["mcp-server-fetch"], vec![], "Needs uv (uvx)."),
        stdio("time", "Time",
            "Current time and timezone conversion, grounded in the host clock.",
            "Utilities", "https://github.com/modelcontextprotocol/servers",
            "uvx", &["mcp-server-time"], vec![], "Needs uv (uvx)."),
        http("github", "GitHub",
            "Repos, files, issues, pull requests and Actions — GitHub's official server.",
            "Code", "https://github.com/github/github-mcp-server",
            "https://api.githubcopilot.com/mcp/",
            vec![h("Authorization", "GitHub token (sent as Bearer …)", true)],
            "Paste a fine-grained personal access token; it is stored masked and sent as a Bearer header."),
        stdio("playwright", "Playwright",
            "Drive a real browser via the accessibility tree — testing and automation.",
            "Browser", "https://github.com/microsoft/playwright-mcp",
            "npx", &["-y", "@playwright/mcp@latest"], vec![], "Needs Node.js 20+."),
        stdio("chrome-devtools", "Chrome DevTools",
            "Inspect a live Chrome: console, network, performance traces.",
            "Browser", "https://github.com/ChromeDevTools/chrome-devtools-mcp",
            "npx", &["-y", "chrome-devtools-mcp@latest"], vec![], "Needs Node.js and Chrome."),
        http("context7", "Context7",
            "Current, version-specific library docs and examples — fewer invented APIs.",
            "Docs", "https://github.com/upstash/context7",
            "https://mcp.context7.com/mcp", vec![],
            "Works without a key (rate-limited)."),
        http("exa", "Exa",
            "Neural web search with clean page content.",
            "Search", "https://github.com/exa-labs/exa-mcp-server",
            "https://mcp.exa.ai/mcp", vec![],
            "Works without a key (rate-limited)."),
        stdio("tavily", "Tavily",
            "Web search and page extraction built for LLM agents.",
            "Search", "https://github.com/tavily-ai/tavily-mcp",
            "npx", &["-y", "tavily-mcp@latest"],
            vec![p("TAVILY_API_KEY", "Tavily API key", true)], "Needs Node.js."),
        stdio("brave-search", "Brave Search",
            "Web, news, image and local search from Brave's own index.",
            "Search", "https://github.com/brave/brave-search-mcp-server",
            "npx", &["-y", "@brave/brave-search-mcp-server"],
            vec![p("BRAVE_API_KEY", "Brave Search API key", true)], "Needs Node.js."),
        stdio("supabase", "Supabase",
            "Tables, SQL, migrations and Edge Functions for your Supabase projects.",
            "Database", "https://github.com/supabase/mcp",
            "npx", &["-y", "@supabase/mcp-server-supabase@latest", "--read-only"],
            vec![p("SUPABASE_ACCESS_TOKEN", "Supabase personal access token", true)],
            "Installed read-only. Needs Node.js. Do not point it at production casually."),
        http("linear", "Linear",
            "Find, create and update Linear issues, projects and comments.",
            "Project", "https://linear.app/docs/mcp",
            "https://mcp.linear.app/mcp",
            vec![h("Authorization", "Linear API key (sent as Bearer …)", true)],
            "Or use the /mcp/readonly URL after install for read-only."),
        http("sentry", "Sentry",
            "Search errors, traces and issues to debug production problems.",
            "Observability", "https://github.com/getsentry/sentry-mcp",
            "https://mcp.sentry.dev/mcp", vec![],
            "Signs in with OAuth in supported clients; if connect fails with 401, add a token header manually."),
        http("stripe", "Stripe",
            "Call the Stripe API and search Stripe docs from the agent.",
            "Payments", "https://docs.stripe.com/mcp",
            "https://mcp.stripe.com",
            vec![h("Authorization", "Stripe agent API key (sent as Bearer …)", true)],
            "Use a restricted/agent key with only the permissions needed — never a full secret key."),
        http("cloudflare", "Cloudflare",
            "Workers, DNS, KV, R2 and more across your Cloudflare account.",
            "Cloud", "https://github.com/cloudflare/mcp-server-cloudflare",
            "https://mcp.cloudflare.com/mcp", vec![],
            "OAuth in supported clients; if connect fails with 401, add a token header manually."),
    ]
}

#[tauri::command]
pub fn mcp_catalog() -> Vec<CatalogEntry> { catalog() }

/// One-click install: writes the catalog entry as a configured server.
/// `values` carries prompted env/header/arg values (keys from the entry).
#[tauri::command]
pub fn mcp_install(id: String, values: BTreeMap<String, String>) -> Result<Vec<McpServerView>, String> {
    let entry = catalog().into_iter().find(|e| e.id == id)
        .ok_or_else(|| format!("unknown catalog entry: {id}"))?;
    let mut env = BTreeMap::new();
    let mut headers = BTreeMap::new();
    for prompt in &entry.prompts {
        let value = values.get(&prompt.key).map(|v| v.trim().to_string()).unwrap_or_default();
        if prompt.required && value.is_empty() {
            return Err(format!("{} is required", prompt.label));
        }
        if value.is_empty() { continue; }
        if prompt.is_header {
            let v = if prompt.key.eq_ignore_ascii_case("authorization") && !value.to_lowercase().starts_with("bearer ") {
                format!("Bearer {value}")
            } else { value };
            headers.insert(prompt.key.clone(), v);
        } else {
            env.insert(prompt.key.clone(), value);
        }
    }
    let mut args = entry.args.clone();
    if let Some(arg_prompt) = &entry.arg_prompt {
        let value = values.get(&arg_prompt.key).map(|v| v.trim().to_string()).unwrap_or_default();
        if arg_prompt.required && value.is_empty() {
            return Err(format!("{} is required", arg_prompt.label));
        }
        for a in args.iter_mut() { *a = a.replace("{folder}", &value); }
    }
    let server = McpServer {
        id: entry.id.clone(), name: entry.name.clone(), transport: entry.transport.clone(),
        command: entry.command.clone(), args, env, url: entry.url.clone(), headers,
        enabled: true, source: entry.id.clone(),
    };
    mcp_save(server)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_entries_are_installable_shapes() {
        let cat = catalog();
        assert!(cat.len() >= 15);
        let mut ids = std::collections::HashSet::new();
        for e in &cat {
            assert!(ids.insert(e.id.clone()), "duplicate {}", e.id);
            assert!(e.repo.starts_with("https://"), "{}", e.id);
            match e.transport.as_str() {
                "stdio" => assert!(!e.command.is_empty() && !e.args.is_empty(), "{}", e.id),
                "http" => assert!(e.url.starts_with("https://"), "{}", e.id),
                other => panic!("{}: {other}", e.id),
            }
        }
    }

    #[test]
    fn exposed_names_are_model_safe() {
        let t = McpTool { server_id: "my-server".into(), server_name: "My".into(),
            name: "read.file".into(), description: String::new(), input_schema: json!({}) };
        assert_eq!(t.exposed_name(), "mcp__my_server__read_file");
    }

    #[test]
    fn http_body_parses_json_and_sse() {
        assert_eq!(parse_http_body(r#"{"jsonrpc":"2.0","id":1,"result":{}}"#).unwrap()["id"], 1);
        let sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"ping\"}\n\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}}\n";
        assert_eq!(parse_http_body(sse).unwrap()["id"], 2);
        assert!(parse_http_body("").is_none());
    }

    #[test]
    fn tool_result_formats_text_and_errors() {
        let r = json!({"content":[{"type":"text","text":"hello"}]});
        assert_eq!(format_tool_result(&r), "hello");
        let e = json!({"isError":true,"content":[{"type":"text","text":"boom"}]});
        assert_eq!(format_tool_result(&e), "tool error: boom");
    }

    #[test]
    fn stdio_roundtrip_with_a_real_mcp_server_script() {
        // A minimal MCP server in Python: initialize + tools/list + tools/call.
        let dir = std::env::temp_dir().join(format!("pt-mcp-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("server.py");
        std::fs::write(&script, r#"
import sys, json
for line in sys.stdin:
    line = line.strip()
    if not line: continue
    msg = json.loads(line)
    if "id" not in msg: continue
    m = msg.get("method")
    if m == "initialize":
        result = {"protocolVersion": "2025-03-26", "capabilities": {}, "serverInfo": {"name": "fake", "version": "1"}}
    elif m == "tools/list":
        result = {"tools": [{"name": "echo", "description": "Echo text", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}}]}
    elif m == "tools/call":
        result = {"content": [{"type": "text", "text": "echo:" + msg["params"]["arguments"].get("text", "")}]}
    else:
        result = {}
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}) + "\n")
    sys.stdout.flush()
"#).unwrap();
        let python = ["python3", "python"].iter()
            .find(|p| std::process::Command::new(p).arg("--version").output().is_ok())
            .expect("python available for MCP test");
        let server = McpServer {
            id: "fake".into(), name: "Fake".into(), transport: "stdio".into(),
            command: python.to_string(), args: vec![script.to_string_lossy().into_owned()],
            env: BTreeMap::new(), url: String::new(), headers: BTreeMap::new(),
            enabled: true, source: String::new(),
        };
        let mut client = McpClient::connect(server, &dir).unwrap();
        let tools = client.list_tools().unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].exposed_name(), "mcp__fake__echo");
        let out = client.call_tool("echo", &json!({"text": "hi"}), Duration::from_secs(10)).unwrap();
        assert_eq!(out, "echo:hi");
    }
}
