# Portal Terminal v0.4 (rewrite in progress)

A terminal with a local-AI (Ollama) agent. v0.3.9 was Electron; v0.4 is **Tauri 2 + Rust + React/TypeScript**,
built to be much faster and smaller while keeping every v0.3.9 feature (tracked in [PARITY.md](PARITY.md)).

Current milestone: **v0.4.0-dev2 (in progress)** (tab/session restore, resizable split panes with cwd inheritance, search case/regex toggles, copy feedback, WCAG AA muted contrast & Settings focus rings, full clipboard plugin wiring, **glass 0.1.5 sync**). See [CHANGELOG.md](CHANGELOG.md).

**Platforms:** Linux and macOS. Windows is out of scope.

## Stack
- **Rust** (`crates/portal-core`): PTY sessions (portable-pty), OSC 133 shell integration for bash/zsh/fish,
  settings/session files, agent safety filter. Later: git2, notify, reqwest + tokio for Ollama.
- **Tauri 2** (`src-tauri`): typed commands + binary channels, WebKitGTK on Linux, WKWebView on macOS.
- **UI** (`ui/`): React 18, Vite 6, xterm.js 5.5. Renderer policy: WebGL on hardware GL for visible panes (context budget 6); DOM when there is no hardware GL; canvas only if `PORTAL_RENDERER=canvas` forces it. Context loss falls back to DOM. Liquid Glass in WebGL2 (no CSS blur); on DOM there is no terminal mirror texture.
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
Bundle targets in `tauri.conf.json` now include `dmg` and `app` alongside `deb`, `rpm`, and `appimage`. On a Mac, `npm run build:ui && npx tauri build --bundles dmg,app` writes packages to `target/release/bundle/`.
Prebuilt installers are produced by the GitHub Actions release workflow (`.github/workflows/release.yml`): it runs on `v*` tag pushes, or manually with a release tag (e.g. `v0.4.0`), and attaches the macOS `.dmg` + zipped `.app` (Apple Silicon, `macos-latest`) and Linux `.deb`, `.rpm`, `.AppImage` (`ubuntu-22.04`, x86_64) to that GitHub release. The package version is `0.4.0` (bumped from `0.4.0-dev1`), so the `v0.4.0` release installers are named with `0.4.0`, e.g. `Portal.Terminal_0.4.0_aarch64.dmg` and `Portal.Terminal_0.4.0_amd64.deb`. The macOS builds are not signed or notarized with an Apple Developer ID yet, so on first launch use right-click → **Open** (or allow it under System Settings → Privacy & Security).
The default shell is zsh via `$SHELL`; bash/zsh/fish integration scripts are already bundled.

Rust >= 1.85, Node >= 20 (both platforms).
Browser-only UI preview with a mock PTY: `npm --prefix ui run dev`, open http://localhost:5173.

Tests: `cargo test --workspace` (real PTYs, golden vectors), `npm --prefix ui run build` (no-blur check + typecheck + bundle).
Perf: `bench/run-baseline.sh` (see [bench/README.md](bench/README.md)) — Linux/Xvfb/xdotool, software rendering, median of 5: PortalShell 229 MB vs v0.3.9 301 MB at 1 terminal (−24%), 251 vs 324 MB at 4 terminals (−23%), `.deb` 2.9 vs 72 MiB, window appears ~0.13 vs 0.32–0.36 s.

Data. `PORTAL_DATA_DIR` overrides the settings/session/chats folder. That folder is created
only when those files are written (`settings_set`, `session_set`; chats persist in dev4).
View, zoom and sidebar keys live in WebKit localStorage, which is a different path.

- Linux settings/session/chats: `~/.config/Portal Terminal/` (same as v0.3.9, so a
  `settings.json` from 0.3.9 is still read).
- Linux WebKit data (verified 2026-12-05): `~/.local/share/org.portalterminal.PortalTerminal/`
  (`localstorage/tauri_localhost_0.localstorage`, plus WebKit cache).
- macOS settings/session/chats: `~/Library/Application Support/Portal Terminal/`
  (`dirs::config_dir()`, not verified on a Mac in this tree).
- macOS WebKit data (unverified): expected at `~/Library/WebKit/org.portalterminal.PortalTerminal/`,
  with the usual Application Support / Caches dirs for the bundle id `org.portalterminal.PortalTerminal`.

## Shortcuts (dev2)
Ctrl+Shift+T (⌘⇧T on macOS) new tab · Ctrl+Shift+D split/unsplit pane (inherits cwd; drag divider 20–80%, double-click/Enter/Space resets 50/50, arrows resize) · Ctrl+F find in terminal (`Alt+C` match case, `Alt+R` regex) · Ctrl+Shift+W close focused pane or tab (needs terminal focus) ·
Ctrl+` toggles Chat ↔ Split (from Terminal view it jumps to Chat, same as v0.3.9) ·
Ctrl+Shift+C / Ctrl+Shift+V copy/paste · Ctrl+C copies when text is selected (and does
not send SIGINT) · right-click copy/paste · Ctrl+= / Ctrl+- / Ctrl+0 zoom ·
Ctrl+Shift+R reload UI. The UI treats the Command key like Ctrl.

Default UI is Brad's PortalShell (Split view: chat above a terminal). Append `?ui=dev1`
to the page URL for Greg's App, which is what the benches use.

**Liquid Glass (portal-glass 0.1.5 sync).** `ui/src/glass/` is a verbatim copy of
[portal-glass](../portal-glass) `e991481`; edit it there and re-sync, not here. All glass is WebGL2 (an SDF with
refraction), with a plain-tint fallback on slow or missing GL and for reduced motion. There is no CSS blur.
- **Shape:** G2 squircle corners everywhere. Native CSS `corner-shape` where supported, otherwise an SVG path, and
  pills are stadiums. Each squircle is also clipped, so clicks outside the curve don't hit it.
- **Look:** solid black background, no glint or specular highlights, orange `#FF7A1A` for accents only. Text on
  orange uses `--on-accent` (`#0A0A0A`, 7:1+).
- **Focus & contrast:** muted text (`--pt-fg3`) meets WCAG AA (≥ 4.5:1) on every theme, and all text/select/textarea fields (including Settings) show a 2px accent ring that follows the shape (`ui/src/components/FocusRing.tsx`, or
  `focusRing` on `GlassPanel`).
- **Test hooks:** `?glass=on|off|auto|fallback` and `?forceSvg` (SVG squircle path even where `corner-shape`
  works).

## Roadmap
| Milestone | Scope |
|---|---|
| dev1 / dev1.2 | Tauri/React scaffold, Rust PTY, tabs, shell integration, streaming + backpressure, zoom, settings backend, PortalShell + glass 0.1.5 (G2 squircles, solid black, focus rings, --on-accent 7:1+, single-source tint coverage), safety filter, clipboard plugin, Vitest, perf baseline |
| **dev2** (this, in progress) | Terminal features: split panes (cwd inheritance, focused close), search, blocks rail, clipboard plugin across PortalShell, tab/session restore (`session_get`/`session_set`/`term_cwd`), nano autocomplete, settings UI, typing-latency probe |
| dev3 | Project tools: git chip/diff/PR helpers (git2), file tree (notify), folder pickers |
| dev4 | AI: Ollama chat streaming, agent tools + approvals + safety filter, model manager, fallback chain, slash commands, chats |
| v0.4.0 | Liquid Glass + animations, packaging (deb/rpm/AppImage/Flatpak on Linux, dmg/app on macOS), install.sh, single instance |

## Team
Greg: Rust backend, architecture, porting. Brad: React UI, animations, Liquid Glass. Timmy: parity, perf, visual QA.
