// Portal Terminal v0.4 — Tauri 2 shell. All real work lives in `portal-core`;
// this file only adapts it to typed Tauri commands and channels.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use portal_core::PtyManager;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub struct AppState {
    pub pty: Arc<PtyManager>,
    pub settings: Mutex<portal_core::settings::Settings>,
    pub integration_dir: Option<PathBuf>,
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

fn main() {
    let pty = Arc::new(PtyManager::new());
    let pty_for_exit = pty.clone();
    tauri::Builder::default()
        .setup(move |app| {
            let settings = portal_core::settings::Settings::load(&portal_core::paths::settings_file());
            let integration_dir = find_integration_dir(app);
            app.manage(AppState { pty, settings: Mutex::new(settings), integration_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::settings_get,
            commands::term_create,
            commands::term_write,
            commands::term_write_binary,
            commands::term_resize,
            commands::term_kill,
            commands::term_ack,
            commands::term_list,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Portal Terminal")
        .run(move |_app, event| {
            if let tauri::RunEvent::Exit = event {
                pty_for_exit.kill_all();
            }
        });
}
