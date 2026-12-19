<p align="center">
  <img src="assets/readme-hero.png" alt="Portal Terminal v0.4.5: a lightweight, Linux-first terminal. 229 MB with one terminal against 301 MB in v0.3.9." width="100%">
</p>

# Portal Terminal

Portal Terminal is a lightweight desktop terminal for Linux, built with Rust, Tauri 2, and React. It has split panes, regex search, command blocks, session restore, and seven themes. It has a local Ollama chat (Hermes 3) beside the terminal, with first-open setup that installs Ollama and pulls the model for you.

**[Download v0.4.5](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.5)** · [Changelog](CHANGELOG.md) · [Architecture](ARCHITECTURE.md)

> **Status:** v0.4.5 adds a hotfix channel so UI fixes auto-apply on launch without a new version, fixes Pull model to pull the model you typed, and makes the model selector dropdown opaque. Signed auto-update remains: a banner on the main screen at launch auto-downloads and installs new releases; quit and relaunch to apply.

## Install

Pick the package for your system from the [v0.4.5 release page](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.5).

| Platform | File | Status |
|---|---|---|
| Debian, Ubuntu (x86_64) | [`Portal.Terminal_0.4.5_amd64.deb`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.5/Portal.Terminal_0.4.5_amd64.deb) | Tested on Linux |
| Fedora and other RPM distros (x86_64) | [`Portal.Terminal-0.4.5-1.x86_64.rpm`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.5/Portal.Terminal-0.4.5-1.x86_64.rpm) | Built by CI, install not yet tested |
| Any Linux (x86_64) | [`Portal.Terminal_0.4.5_amd64.AppImage`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.5/Portal.Terminal_0.4.5_amd64.AppImage) | Built by CI, not yet tested |
| macOS (Apple Silicon) | [`Portal.Terminal_0.4.5_aarch64.dmg`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.5/Portal.Terminal_0.4.5_aarch64.dmg) | Tested on Mac |
| macOS (Apple Silicon) | [`Portal.Terminal_0.4.5_aarch64.app.zip`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.5/Portal.Terminal_0.4.5_aarch64.app.zip) | Tested on Mac |

**Debian or Ubuntu**

```bash
sudo apt install ./Portal.Terminal_0.4.5_amd64.deb
```

The package depends on `libwebkit2gtk-4.1-0` and `libgtk-3-0`.

**Fedora and other RPM distros**

```bash
sudo dnf install ./Portal.Terminal-0.4.5-1.x86_64.rpm
```

**AppImage**

```bash
chmod +x Portal.Terminal_0.4.5_amd64.AppImage
./Portal.Terminal_0.4.5_amd64.AppImage
```

**macOS (Apple Silicon only)**

The macOS builds are **ad-hoc signed**, not signed with an Apple Developer ID and not notarized, so macOS blocks the first launch of a downloaded copy. Open the app once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. You only need to do this once.

If that does not work, run `xattr -dr com.apple.quarantine "/Applications/Portal Terminal.app"` in Terminal.

Checksums for each asset are listed on the [v0.4.5 release page](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.5).

## What is new in v0.4.5

- **Hotfix channel:** UI fixes now auto-apply on launch without issuing a new version — the app checks `hotfix.json` on GitHub, verifies the bundle, and offers Apply now or applies on next restart. Rust/native fixes still ship as releases.
- **Pull model fixed:** Settings → Agent model → **Pull model** pulls the model you typed (inline progress + cancel) instead of opening the Hermes install page, and sets it as the agent model.
- **Dropdown fixed:** the model selector menu is opaque glass with sticky provider headers — home-screen text no longer shows through and overlaps model names.

## What was new in v0.4.4

- **Cloud API keys:** Claude, Gemini, Groq and ChatGPT keys in Settings → Agent & model, with grouped cloud models in the composer selector and streaming chat through the same agent tool loop.
- **Hugging Face models:** search GGUF repos, download a quant with progress, and it imports into Ollama so it appears in the model selector.
- **Settings cleanup:** everyday settings up front, the rest under a collapsible **Advanced** sub-divider.
- **Composer two-row layout:** input on top; + attach and access menu bottom-left, model selector and send bottom-right.
- **Full-Access unrestricted:** no confirmation asks, any path including ~/Documents; the loop re-prompts the model if it still asks permission.
- **Updater fix:** stale mis-tagged releases can no longer outrank the real latest release in the update banner.

## What was new in v0.4.3

- **Updates install themselves.** On launch a glass banner pops up on the main screen with the new version and its Features/Hotfixes, auto-downloads and installs in the background with a progress bar, then offers **Restart to update** — quitting and relaunching applies it too.
- **Signed update feed.** Release CI signs updater artifacts and publishes `latest.json`; installed builds verify signatures before installing.
- **Manual check stays** in Settings → Updates & about.

## What is new in v0.4.2

- **The agent executes.** Tool calls and plain bash blocks route through a glass approval card, run in your working directory, and results feed back to the model — no more narrated commands.
- **Access modes.** Ask for approval, Approve for me (safe auto-runs, unsafe asks), or Full-Access (unrestricted, never asks), switchable from the composer.
- **File upload and model selector** in the composer: attach files into chat context, switch installed Ollama models.
- **File tools** for the agent: read, list, write, and edit with diff approval, path-guarded to your working directory and home.
- **Update check fixed.** It scans the releases list, so new releases actually notify on open with their Features/Hotfixes notes.

## What is new in v0.4.1

- **Chat works.** Local Ollama chat with streaming replies, persisted chats, stop, git status and file list wired to a real Rust backend.
- **First-open setup.** If Ollama or the Hermes 3 8B model is missing, a setup overlay installs Ollama and pulls the model with a progress bar — no separate install step.
- **Glass you can see.** Stronger refraction (19px rim bend) over an aurora backdrop, so panels actually bend light instead of reading flat black.
- **Settings organized** into Agent & model / Terminal / Appearance / Slash commands / Updates & about, with a glass Settings button.
- **Auto-update** wired to GitHub Releases (checks quietly after launch; install from Settings).

## What was in v0.4.0

v0.4.0 replaces the Electron app (v0.3.9) with a Tauri 2 shell, a Rust core, and a React UI.

- **A real terminal.** Rust PTY sessions (`portable-pty`) with bash, zsh, and fish integration. Output streams with backpressure, and shells are cleaned up when you close a window or send a signal.
- **Tabs and split panes.** `Ctrl+Shift+D` splits the tab and the new pane opens in the working directory and shell of the pane you were in. Drag the divider between 20% and 80%, double-click it to reset to 50/50, or resize it with the arrow keys.
- **Search.** `Ctrl+F` finds text in the scrollback. `Aa` (`Alt+C`) matches case and `.*` (`Alt+R`) switches to regex. An invalid regex says so instead of failing silently.
- **Command blocks.** With shell integration (OSC 133), each command becomes a block with its exit status and duration, plus Copy and Rerun. Bash is verified. Zsh and fish scripts ship but are untested.
- **Session restore.** Tabs, working directories, shells, and the active tab come back after a restart. The live directory is saved when you close the window, on `SIGTERM`, and on `SIGHUP`. Running processes are not restored.
- **Clipboard.** `Ctrl+Shift+C`, `Ctrl+Shift+V`, and right-click copy and paste go through the Tauri clipboard plugin. `Ctrl+C` copies when text is selected and sends SIGINT when nothing is.
- **Themes.** Black (default), White, Warp Dark, Dracula, Nord, Solarized Dark, and One Dark. Muted text meets WCAG AA (4.5:1) on every theme.
- **Liquid Glass UI.** See [below](#liquid-glass).
- **Small packages.** The `.deb` is 2.76 MiB.

Under the hood, `portal-core` also contains a command safety filter (blocks `reboot` and `shutdown`, `curl | sh`, `git reset --hard`, `git push --force`, and similar, including wrapped forms like `echo reboot | sh`) with 80 golden test vectors. Nothing in the app calls it yet. It exists for the agent in a later milestone.

## Screenshots

These are captures of the v0.4.0 `.deb` running on Linux. They were taken under software rendering, so the glass surfaces use the plain-tint fallback. Captures on a GPU are still to do.

**Two panes, regex search for `Cargo|README|src`**

![Portal Terminal with two split panes and the regex search bar open, highlighting matches for Cargo, README, and src](assets/screenshot-split-search.png)

**Command blocks with exit status, duration, Copy, and Rerun**

![Portal Terminal with the command blocks panel open above the terminal](assets/screenshot-command-blocks.png)

**Themes**

![Six themes side by side: Black, Nord, Dracula, One Dark, Warp Dark, and Solarized Dark](assets/screenshot-themes.png)

The app opens in Split view, with a chat panel above the terminal. That panel is a UI preview in v0.4.0 (see below). Click **Terminal** in the view switcher at the top right for the full-window terminal shown above.

## Performance

PortalShell is the default UI. Numbers are against v0.3.9 (Electron), taken in the same session.

| | v0.3.9 | v0.4.0 | Change |
|---|---|---|---|
| Memory, 1 terminal | 301 MB | **229 MB** | −24% |
| Memory, 4 terminals | 324 MB | **251 MB** | −23% |
| Window appears | 0.32–0.36 s | **~0.13 s** | |
| `.deb` size | 72 MiB | **2.76 MiB** | |

*Measured on Linux with software rendering (no GPU). Median of 5 runs. Memory is PSS, the shared-memory-aware figure. Run under Xvfb with xdotool. macOS and GPU numbers are not recorded yet. Typing latency and output throughput are not published for this release.* Scripts and raw results are in [`bench/`](bench/README.md).

## Keyboard shortcuts

On macOS, the Command key works like Ctrl.

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+T` | New tab |
| `Ctrl+Shift+D` | Split or unsplit the pane (the new pane inherits the working directory) |
| `Ctrl+Shift+W` | Close the focused pane, or the tab if it is not split (terminal must have focus) |
| `Ctrl+F` | Search the scrollback |
| `Alt+C` / `Alt+R` | In search: match case / regex |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy / paste |
| `Ctrl+C` | Copy when text is selected, otherwise interrupt |
| Right-click | Copy the selection, or paste when nothing is selected |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset |
| `Ctrl+Shift+R` | Reload the UI |
| `` Ctrl+` `` | Switch between Chat and Split view |

## Liquid Glass

The interface uses a glass look drawn in WebGL2 (a signed-distance-field shader with refraction). It is cheap by default.

- **No CSS blur anywhere.** No `backdrop-filter`, no `filter: blur`. The build fails if it finds one.
- **Auto, On, or Off.** The default, Auto, falls back to a plain tint when the GPU is slow, WebGL2 is missing, or reduced motion is set. Choose On or Off in Settings.
- **Squircle corners.** Panels, buttons, fields, and menus use continuous (G2) corners instead of circular arcs. Clicks outside the curve do not land on the element.
- **Black background, orange for accents only.** Text on orange uses near-black (`#0A0A0A`, 7:1 or better).
- **Visible focus.** Every text field, including all of Settings, shows a 2px accent ring that follows the shape.

## What is not in v0.4.0

v0.4.0 is the terminal. These parts are not working yet:

| Area | State in v0.4.0 | Planned |
|---|---|---|
| Chat with a local Ollama model | Panel and settings are in the UI. Sending a message returns an error, because the backend is not written. | dev4 |
| Agent that runs commands and edits files, with approval cards | Not started. | dev4 |
| Model manager, fallback chain, remote Ollama host, slash commands, saved chats | Settings fields exist, but there is no backend. | dev4 |
| Command safety filter in the agent path | The filter and its tests exist. Nothing calls it yet. | dev4 |
| File tree and git status chip | UI only, no backend. | dev3 |
| Nano autocomplete | A setting exists. The feature is not in the changelog. | dev2 follow-up |
| Flatpak, `install.sh`, single-instance lock | Not done. | Later |

There are no dates for these. Per-feature status is in [PARITY.md](PARITY.md).

Known rough edges: the White theme has low-contrast pills under software rendering, and the Settings dropdowns render with a light background.

## Build from source

Requires Rust 1.85 or newer and Node 20 or newer.

**Linux (Debian or Ubuntu)**

```bash
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev
npm install && npm --prefix ui install
npm run dev                                   # Tauri dev build with hot reload
npm run build:ui && cargo build --release -p portal-terminal --features custom-protocol
./target/release/portal-terminal
npx tauri build --bundles deb,rpm,appimage    # packages land in target/release/bundle/
```

**macOS**

```bash
xcode-select --install
npm install && npm --prefix ui install
npm run build:ui && npx tauri build --bundles dmg,app
```

**Tests**

```bash
cargo test --workspace         # real PTYs and golden safety vectors
npm --prefix ui test           # Vitest
npm --prefix ui run build      # typecheck, bundle, and the no-blur check
```

To work on the UI alone, run `npm --prefix ui run dev` and open http://localhost:5173. It uses a mock PTY and mock chat data, so it is a preview and not the real app.

## Where your data lives

- Linux: `~/.config/Portal Terminal/` (settings and `session.json`). This is the same folder as v0.3.9, so an existing `settings.json` is still read.
- macOS: `~/Library/Application Support/Portal Terminal/` (not verified on a Mac).
- Set `PORTAL_DATA_DIR` to use a different folder.

## Platforms

Linux x86_64 is the tested platform. macOS on Apple Silicon is also tested, on a Mac. Windows is out of scope.

## Contributing

Bug reports are the most useful thing right now, especially from macOS and from machines with a GPU. [Open an issue](https://github.com/ChickentheDev/Portal-Terminal/issues) with your OS, the package you used, and what happened. For code changes, run the tests above first, and open an issue before starting anything large.

## License

MIT, as declared in `Cargo.toml`.
