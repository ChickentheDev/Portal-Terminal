<p align="center">
  <img src="assets/readme-hero.png" alt="Portal Terminal v0.4.0: a lightweight, Linux-first terminal. 229 MB with one terminal against 301 MB in v0.3.9." width="100%">
</p>

# Portal Terminal

Portal Terminal is a lightweight desktop terminal for Linux, built with Rust, Tauri 2, and React. It has split panes, regex search, command blocks, session restore, and seven themes. A local Ollama agent that asks before it runs commands is the next big milestone.

**[Download v0.4.0](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.0)** · [Changelog](CHANGELOG.md) · [Architecture](ARCHITECTURE.md)

> **Status:** v0.4.0 is the terminal release. The chat panel, file tree, and git chip are in the UI but have no backend yet, so they do not work. See [What is not in v0.4.0](#what-is-not-in-v040).

## Install

Pick the package for your system from the [v0.4.0 release page](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.0).

| Platform | File | Status |
|---|---|---|
| Debian, Ubuntu (x86_64) | [`Portal.Terminal_0.4.0_amd64.deb`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.0/Portal.Terminal_0.4.0_amd64.deb) | Tested on Linux |
| Fedora and other RPM distros (x86_64) | [`Portal.Terminal-0.4.0-1.x86_64.rpm`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.0/Portal.Terminal-0.4.0-1.x86_64.rpm) | Built by CI, install not yet tested |
| Any Linux (x86_64) | [`Portal.Terminal_0.4.0_amd64.AppImage`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.0/Portal.Terminal_0.4.0_amd64.AppImage) | Built by CI, not yet tested |
| macOS (Apple Silicon) | [`Portal.Terminal_0.4.0_aarch64.dmg`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.0/Portal.Terminal_0.4.0_aarch64.dmg) | Built by CI, **not yet tested on a Mac** |
| macOS (Apple Silicon) | [`Portal.Terminal_aarch64.app.zip`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.4.0/Portal.Terminal_aarch64.app.zip) | Built by CI, **not yet tested on a Mac** |

**Debian or Ubuntu**

```bash
sudo apt install ./Portal.Terminal_0.4.0_amd64.deb
```

The package depends on `libwebkit2gtk-4.1-0` and `libgtk-3-0`.

**Fedora and other RPM distros**

```bash
sudo dnf install ./Portal.Terminal-0.4.0-1.x86_64.rpm
```

**AppImage**

```bash
chmod +x Portal.Terminal_0.4.0_amd64.AppImage
./Portal.Terminal_0.4.0_amd64.AppImage
```

**macOS (Apple Silicon only)**

The macOS builds are **ad-hoc signed**: the whole app bundle is signed, but not with an Apple Developer ID, and it is not notarized. Because macOS does not know the developer, it blocks the first launch of a downloaded copy. To open it anyway, use one of these:

1. In Finder, **right-click** (or Control-click) `Portal Terminal.app` and choose **Open**, then click **Open** again in the dialog.
2. Or try to open the app once, then go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to the Portal Terminal message.
3. Or remove the download quarantine flag in Terminal:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Portal Terminal.app"
   ```

You only need to do this once. If macOS says **"Portal Terminal is damaged and can't be opened"**, you have an older download from before the signing fix; download the current `.dmg` again, and if it still happens, run the `xattr` command above.

The macOS builds are still new on Mac hardware, so expect rough edges and please [open an issue](https://github.com/ChickentheDev/Portal-Terminal/issues) if you find one.

<details>
<summary>SHA-256 checksums</summary>

```
a1211c9a5775b27699ae94aada8fda19d622655f57d068672e4dfa139d70d919  Portal.Terminal_0.4.0_amd64.deb
7111c3252f731b1c7d0db07ff338a6cd4554fce0a5f64ef38fea7c62c597b714  Portal.Terminal-0.4.0-1.x86_64.rpm
737d6dd29f0f710289ee852ff5222d43ec7b6ec279120975821384a98ea899bd  Portal.Terminal_0.4.0_amd64.AppImage
cd3d3ad3440222a7ab4b4ccdfdc189a5b4f34a9cef337afb8815569b7fbc3b73  Portal.Terminal_0.4.0_aarch64.dmg
8e18ae4cce40b3710cc95278b5cfceb2fccd74eaf35d56d954df18b57805a9a4  Portal.Terminal_aarch64.app.zip
```

</details>

## What is in v0.4.0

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

Linux x86_64 is the tested platform. macOS on Apple Silicon is built and attached to each release but has not been tested on hardware. Windows is out of scope.

## Contributing

Bug reports are the most useful thing right now, especially from macOS and from machines with a GPU. [Open an issue](https://github.com/ChickentheDev/Portal-Terminal/issues) with your OS, the package you used, and what happened. For code changes, run the tests above first, and open an issue before starting anything large.

## License

MIT, as declared in `Cargo.toml`.
