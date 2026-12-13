//! Portal Terminal backend core.
//!
//! Pure Rust, no GUI dependencies, so `cargo test -p portal-core` runs
//! anywhere (CI, headless boxes). The Tauri shell in `src-tauri/` is a
//! thin adapter that exposes this crate over typed commands + channels.
//!
//! Modules:
//! - [`pty`]: PTY sessions (spawn the user's shell, write, resize, kill,
//!   batched output streaming with optional ack-based backpressure).
//! - [`osc133`]: streaming OSC 133 marker parser (command blocks).
//! - [`shell_integration`]: bash/zsh/fish injection without touching dotfiles
//!   (replaces the v0.3.9 `pty_bridge.py` launch logic; no Python needed).
//! - [`settings`]: the v0.3.9 `settings.json` schema, defaults and validation.
//! - [`session`]: tab-restore state (`session.json`) parse/build/sanitize.
//! - [`paths`]: where v0.3.9 keeps its data (for migration / compatibility).

pub mod osc133;
pub mod paths;
pub mod pty;
pub mod safety;
pub mod session;
pub mod settings;
pub mod shell_integration;

pub use osc133::{Osc133Parser, OscEvent};
pub use pty::{PtyError, PtyManager, SessionId, SessionSink, SpawnOptions, SpawnResult};

/// Crate version (mirrors the workspace version).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
