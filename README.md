# Portal Terminal v0.4 (rewrite in progress)

A terminal with a local-AI (Ollama) agent. v0.3.9 was Electron; v0.4 is **Tauri 2 + Rust + React/TypeScript**,
built to be much faster and smaller while keeping every v0.3.9 feature (tracked in [PARITY.md](PARITY.md)).

Current milestone: **v0.4.0-dev1.1** (core terminal). See [CHANGELOG.md](CHANGELOG.md).

**Platforms:** Linux and macOS. Windows is out of scope.

## Stack
- **Rust** (`crates/portal-core`): PTY sessions (portable-pty), OSC 133 shell integration for bash/zsh/fish,
  settings/session files, agent safety filter. Later: git2, notify, reqwest + tokio for Ollama.
- **Tauri 2** (`src-tauri`): typed commands + binary channels, WebKitGTK on Linux, WKWebView on macOS.
- **UI** (`ui/`): React 18, Vite 6, xterm.js 5.5 (WebGL/canvas/DOM renderers), Liquid Glass in WebGL2 (no CSS blur).
- Design and the full command/event contract: [ARCHITECTURE.md](ARCHITECTURE.md). TS types: `ui/src/api/types.ts`.

## Build and run

### Linux
System packages (Debian/Ubuntu):
```bash
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev
```
```bash
npm install && npm --prefix ui install
npm run dev                      # tauri dev: Vite on :5173 + the app with hot reload
npm run build:ui && cargo build --release -p portal-terminal --features custom-protocol
./target/release/portal-terminal
npx tauri build --bundles deb,rpm,appimage   # packages in target/release/bundle/
```

### macOS
Install Xcode Command Line Tools (`xcode-select --install`). Rust >= 1.85, Node >= 20. The webview is
WKWebView (no WebKitGTK packages). Same `npm run dev` / `npm run build:ui` flow as Linux.
A `.dmg` / `.app` bundle target is not in `tauri.conf.json` yet (Linux-only targets today).
The default shell is zsh via `$SHELL`; bash/zsh/fish integration scripts are already bundled.

Rust >= 1.85, Node >= 20 (both platforms).
Browser-only UI preview with a mock PTY: `npm --prefix ui run dev`, open http://localhost:5173.

Tests: `cargo test --workspace` (real PTYs, golden vectors), `npm --prefix ui run build` (no-blur check + typecheck + bundle).
Perf: `bench/run-baseline.sh` (see [bench/README.md](bench/README.md)) — the harness is Linux/Xvfb/xdotool today.

Data (same folder as v0.3.9: `settings.json`, `session.json`, `chats/`). Override with `PORTAL_DATA_DIR`.
- Linux: `~/.config/Portal Terminal/`
- macOS: `~/Library/Application Support/Portal Terminal/`

## Shortcuts (dev1)
Ctrl+Shift+T (⌘⇧T on macOS) new tab · Ctrl+Shift+W close tab · Ctrl+` chat/terminal toggle ·
Ctrl+Shift+C / Ctrl+Shift+V copy/paste · Ctrl+C copies when text is selected · right-click copy/paste ·
Ctrl+= / Ctrl+- / Ctrl+0 zoom · Ctrl+Shift+R reload UI. The UI treats the Command key like Ctrl.

## Roadmap
| Milestone | Scope |
|---|---|
| **dev1** (this) | Tauri/React scaffold, Rust PTY, tabs, shell integration, streaming + backpressure, zoom, settings backend, perf baseline |
| dev2 | Terminal features: split panes, search, blocks rail, nano autocomplete, tab/session restore, settings UI, typing-latency probe |
| dev3 | Project tools: git chip/diff/PR helpers (git2), file tree (notify), folder pickers |
| dev4 | AI: Ollama chat streaming, agent tools + approvals + safety filter, model manager, fallback chain, slash commands, chats |
| v0.4.0 | Liquid Glass + animations, packaging (deb/rpm/AppImage/Flatpak on Linux, dmg/app on macOS), install.sh, single instance |

## Team
Greg: Rust backend, architecture, porting. Brad: React UI, animations, Liquid Glass. Timmy: parity, perf, visual QA.
