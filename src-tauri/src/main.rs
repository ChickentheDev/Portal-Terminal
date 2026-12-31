// Portal Terminal v0.4 — Tauri 2 shell. All real work lives in `portal-core`;
// this file only adapts it to typed Tauri commands and channels.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod chat;
mod commands;
mod ollama_setup;
mod huggingface;
mod providers;
mod hotfix;
mod mcp;
mod skills;

use portal_core::PtyManager;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub struct AppState {
    pub pty: Arc<PtyManager>,
    pub settings: Mutex<portal_core::settings::Settings>,
    pub integration_dir: Option<PathBuf>,
    pub last_session: Mutex<Option<portal_core::session::SessionState>>,
    /// Cancel flag for a running first-run Ollama setup (ollama_setup.rs).
    pub ollama_cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    pub hf_cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Stop flags for running chat turns, by chat id (chat.rs).
    pub chat_stops: chat::ChatStops,
    pub tool_decisions: chat::ToolDecisions,
    pub tool_remembered: chat::ToolRemembered,
}

/// Bundled `shell-integration/` (resource dir), else the repo copy in dev.
fn find_integration_dir(app: &tauri::App) -> Option<PathBuf> {
    let mut candidates = vec![];
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("shell-integration"));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../shell-integration"));
    candidates.into_iter().find(|p| p.join("bash.sh").is_file())
}

/// SIGTERM/SIGHUP/SIGINT sent to the app alone (logout, `kill`, Ctrl+C in the
/// launching terminal) used to leave every shell and its background jobs
/// running, because `RunEvent::Exit` never ran (Timmy's QA L5). Hang up all
/// PTY sessions (bash forwards SIGHUP to its jobs), then exit through Tauri.
/// SIGKILL cannot be caught; those shells still exit when their PTY closes.
#[cfg(unix)]
fn install_signal_handler(app: tauri::AppHandle, pty: Arc<PtyManager>) {
    use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
    use signal_hook::iterator::Signals;
    let Ok(mut signals) = Signals::new([SIGTERM, SIGHUP, SIGINT]) else { return };
    std::thread::spawn(move || {
        if signals.forever().next().is_some() {
            if let Some(state) = app.try_state::<AppState>() {
                commands::flush_live_session(&state);
            }
            pty.kill_all();
            // Give the shells a moment to forward SIGHUP to their jobs.
            std::thread::sleep(std::time::Duration::from_millis(150));
            app.exit(0);
        }
    });
}

fn main() {
    let pty = Arc::new(PtyManager::new());
    let pty_for_exit = pty.clone();
    #[cfg(unix)]
    let pty_for_signals = pty.clone();
    tauri::Builder::default()
        // Hotfix bundle protocol: serves the sha256-verified stored UI
        // bundle (hotfix.rs) so CSP needs no unsafe-inline/eval.
        .register_uri_scheme_protocol("hotfix", |_ctx, request| {
            let (status, mime, body) = hotfix::serve_bundle(request.uri().path());
            tauri::http::Response::builder()
                .status(status)
                .header("Content-Type", mime)
                .header("Cache-Control", "no-store")
                .body(body)
                .unwrap()
        })
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(move |app| {
            #[cfg(unix)]
            install_signal_handler(app.handle().clone(), pty_for_signals);
            let settings = portal_core::settings::Settings::load(&portal_core::paths::settings_file());
            let integration_dir = find_integration_dir(app);
            app.manage(AppState { pty, settings: Mutex::new(settings), integration_dir, last_session: Mutex::new(None), ollama_cancel: Default::default(), hf_cancel: Default::default(), chat_stops: Default::default(), tool_decisions: Default::default(), tool_remembered: Default::default() });
            Ok(())
        })
        // A webview reload (or navigation) drops every JS Channel; the old PTYs
        // would keep running with nobody reading them (v0.3.9 bug B-01). Kill and
        // reap them when the main page starts loading. The restored UI spawns
        // fresh sessions.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<AppState>() {
                    commands::flush_live_session(&state);
                }
            }
        })
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(state) = webview.try_state::<AppState>() {
                    let n = state.pty.list().len();
                    if n > 0 {
                        log::info!("page load: killing {n} orphaned PTY session(s)");
                        state.pty.kill_all();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::settings_get,
            commands::settings_set,
            commands::term_create,
            commands::term_write,
            commands::term_write_binary,
            commands::term_resize,
            commands::term_kill,
            commands::term_ack,
            commands::term_list,
            commands::term_cwd,
            commands::session_get,
            commands::session_set,
            commands::ui_set_zoom,
            ollama_setup::ollama_status,
            ollama_setup::ollama_start,
            ollama_setup::ollama_setup_run,
            ollama_setup::ollama_setup_cancel,
            ollama_setup::ollama_model_pull,
            chat::chats_list,
            chat::chats_create,
            chat::chats_get,
            chat::chats_rename,
            chat::chats_delete,
            chat::chat_send,
            chat::chat_stop,
            chat::tool_decide,
            chat::git_status,
            chat::files_list,
            chat::auto_get,
            chat::auto_set,
            commands::open_url,
            providers::provider_keys_status,
            providers::provider_key_set,
            providers::provider_key_remove,
            providers::provider_key_test,
            huggingface::hf_search,
            huggingface::hf_files,
            huggingface::hf_download,
            huggingface::hf_cancel,
            hotfix::hotfix_status,
            hotfix::hotfix_check,
            chat::diff_revert,
            chat::diff_keep,
            mcp::mcp_list,
            mcp::mcp_save,
            mcp::mcp_remove,
            mcp::mcp_toggle,
            mcp::mcp_test,
            mcp::mcp_catalog,
            mcp::mcp_install,
            skills::skills_list,
            skills::skills_save,
            skills::skills_remove,
            skills::skills_toggle,
            skills::skills_catalog,
            skills::skills_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Portal Terminal")
        .run(move |app, event| {
            match event {
                tauri::RunEvent::ExitRequested { .. } => {
                    if let Some(state) = app.try_state::<AppState>() {
                        commands::flush_live_session(&state);
                    }
                }
                tauri::RunEvent::Exit => {
                    if let Some(state) = app.try_state::<AppState>() {
                        commands::flush_live_session(&state);
                    }
                    pty_for_exit.kill_all();
                }
                _ => {}
            }
        });
}
