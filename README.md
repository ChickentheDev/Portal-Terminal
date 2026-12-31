<p align="center">
  <img src="assets/readme-hero.png" alt="Portal Terminal v0.5.0: a lightweight, Linux-first terminal. 229 MB with one terminal against 301 MB in v0.3.9." width="100%">
</p>

# Portal Terminal

Portal Terminal is a lightweight desktop terminal for Linux, built with Rust, Tauri 2, and React. It has split panes, regex search, command blocks, session restore, and seven themes. Beside the terminal it has an AI chat and agent, using a local Ollama model (Hermes 3 by default) or a cloud model (Claude, Gemini, Groq or ChatGPT) once you add an API key. The agent can run commands and read, write and edit files, with approval cards. First-open setup installs Ollama and pulls the model for you.

**[Download v0.5.0](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.5.0)** · [Changelog](CHANGELOG.md) · [Architecture](ARCHITECTURE.md)

> **Status:** v0.5.0 adds MCP support with a one-click MCP library, a skills system with a one-click skills library, and post-edit diff cards with per-file revert. Signed auto-update remains: a banner on the main screen at launch auto-downloads and installs new releases; quit and relaunch to apply.

## Install

Pick the package for your system from the [v0.5.0 release page](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.5.0).

| Platform | File | Status |
|---|---|---|
| Debian, Ubuntu (x86_64) | [`Portal.Terminal_0.5.0_amd64.deb`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.5.0/Portal.Terminal_0.5.0_amd64.deb) | Tested on Linux |
| Fedora and other RPM distros (x86_64) | [`Portal.Terminal-0.5.0-1.x86_64.rpm`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.5.0/Portal.Terminal-0.5.0-1.x86_64.rpm) | Built by CI, install not yet tested |
| Any Linux (x86_64) | [`Portal.Terminal_0.5.0_amd64.AppImage`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.5.0/Portal.Terminal_0.5.0_amd64.AppImage) | Built by CI, not yet tested |
| macOS (Apple Silicon) | [`Portal.Terminal_0.5.0_aarch64.dmg`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.5.0/Portal.Terminal_0.5.0_aarch64.dmg) | Tested on Mac |
| macOS (Apple Silicon) | [`Portal.Terminal_0.5.0_aarch64.app.zip`](https://github.com/ChickentheDev/Portal-Terminal/releases/download/v0.5.0/Portal.Terminal_0.5.0_aarch64.app.zip) | Tested on Mac |

**Debian or Ubuntu**

```bash
sudo apt install ./Portal.Terminal_0.5.0_amd64.deb
```

The package depends on `libwebkit2gtk-4.1-0` and `libgtk-3-0`.

**Fedora and other RPM distros**

```bash
sudo dnf install ./Portal.Terminal-0.5.0-1.x86_64.rpm
```

**AppImage**

```bash
chmod +x Portal.Terminal_0.5.0_amd64.AppImage
./Portal.Terminal_0.5.0_amd64.AppImage
```

**macOS (Apple Silicon only)**

The macOS builds are **ad-hoc signed**, not signed with an Apple Developer ID and not notarized, so macOS blocks the first launch of a downloaded copy. Open the app once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. You only need to do this once.

If that does not work, run `xattr -dr com.apple.quarantine "/Applications/Portal Terminal.app"` in Terminal.

Checksums for each asset are listed on the [v0.5.0 release page](https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.5.0).

## What is new in v0.5.0

- **MCP support + MCP library:** Settings → MCP servers connects stdio or remote-HTTP Model Context Protocol servers; their tools join the agent loop under your access mode. The built-in library installs popular servers in one click (Filesystem, Git, Memory, GitHub, Playwright, Chrome DevTools, Context7, Exa, Tavily, Brave Search, Supabase, Linear, Sentry, Stripe, Cloudflare, and more), prompting only for a required key or folder, stored masked.
- **Skills + skills library:** instruction packs the agent follows when a request matches, or via `/name` in the composer. One-click install fetches the live SKILL.md from popular public collections (Anthropic, Superpowers, Vercel, Matt Pocock). Custom skills too.
- **Diff preview:** every agent file write/edit leaves a diff card in chat with Keep / Revert file, in every access mode (Full-Access still never asks first).

- **README matches the app:** the README no longer says chat errors or that the agent is "not started". It now describes the chat and agent in v0.4.5: local Ollama and cloud chat, the agent running commands and editing files with approval cards, access modes, saved chats, the file tree and git status. A short list covers what is still missing.
- **MIT license:** the repo now has an MIT `LICENSE` file (Copyright (c) 2026 Sam Mingus), and `ui/package.json` declares MIT too.
- **No app changes:** the terminal, chat and agent behave as in v0.4.5. The version bump lets installed builds update to this release.

## What was new in v0.4.5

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

Under the hood, `portal-core` also contains a command safety filter (blocks `reboot` and `shutdown`, `curl | sh`, `git reset --hard`, `git push --force`, and similar, including wrapped forms like `echo reboot | sh`) with 80 golden test vectors. As of v0.5.0 the agent calls this filter in Approve-for-me mode: a match always asks first. Full-Access remains unrestricted and never asks.

## Screenshots

These are captures of the v0.4.0 `.deb` running on Linux. They were taken under software rendering, so the glass surfaces use the plain-tint fallback. Captures on a GPU are still to do.

**Two panes, regex search for `Cargo|README|src`**

![Portal Terminal with two split panes and the regex search bar open, highlighting matches for Cargo, README, and src](assets/screenshot-split-search.png)

**Command blocks with exit status, duration, Copy, and Rerun**

![Portal Terminal with the command blocks panel open above the terminal](assets/screenshot-command-blocks.png)

**Themes**

![Six themes side by side: Black, Nord, Dracula, One Dark, Warp Dark, and Solarized Dark](assets/screenshot-themes.png)

The app opens in Split view, with a chat panel above the terminal. In these v0.4.0 captures that panel was a UI preview; since v0.4.1 it runs the chat and agent described above. Click **Terminal** in the view switcher at the top right for the full-window terminal shown above.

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

## Chat and agent in v0.5.0

The chat and agent that v0.4.0 listed as upcoming shipped in v0.4.1 through v0.4.4 and are part of v0.5.0:

- **Chat.** Streaming replies from a local Ollama model, or from Claude, Gemini, Groq or ChatGPT with an API key saved in Settings → Agent & model. Chats are saved, and you can stop a reply.
- **Agent.** The model can run commands and read, list, write and edit files. Commands and file writes or edits go through a glass approval card (Run, Deny, Always run). Results go back to the model, and command results show as a card with **Send to terminal**.
- **Access modes**, chosen in the composer: **Ask for approval** (every command or edit asks), **Approve for me** (safe actions run, destructive, network or privilege actions ask) and **Full-Access** (never asks).
- **Models.** The composer model selector lists installed Ollama models and, with a key saved, cloud models. **Pull model** in Settings pulls a model, and Hugging Face GGUF models can be downloaded and imported into Ollama. Files can be attached to a message.
- **Ollama address.** The Ollama host setting is used for chat, so Ollama can run on another machine.
- **Files and git.** The sidebar has a file tree with git status badges, and the header shows the branch and change count.

## Known limitations in v0.5.0

- **Command safety filter not wired in.** `portal-core::safety` and its tests exist, but the agent does not call it. In Approve for me, a separate pattern list in the agent decides which commands ask first. In Ask for approval, every command asks. In Full-Access, nothing asks.
- **Model fallback does nothing.** Settings has "Fall back to another model if the agent model fails", but chat does not switch models when one fails.
- **Slash commands are only a menu.** Typing `/` shows `/review`, `/commit-msg`, `/explain`, `/changelog`, `/pr` and your own commands from Settings. Picking one only fills in its name. Nothing expands it, for example by attaching the git diff.
- **Settings with no effect yet:** Nano autocomplete and Project context.
- **Not included:** Flatpak, `install.sh` and a single-instance lock (a second launch opens a second window).

Per-feature status from the v0.4.0 port is in [PARITY.md](PARITY.md).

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

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Sam Mingus.
