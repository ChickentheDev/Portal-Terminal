# Changelog

## Unreleased

### Added
- **Token-saving skills in the library (Sam, 2026-12-31):** Caveman (terse answer-first replies), Context Compression (handoff summaries for long chats), Repo Distiller (compact repo map, read only what matches), and Token-Efficient Workflow (read less, minimal-diff edits) join the skills library under Efficiency — 31 entries total. Post-v0.5.0 main change for the 0.5 line; ships in the next release.

## v0.5.0 — 2026-12-31

### Added
- **MCP support (Sam, 2026-12-31):** Settings → MCP servers adds stdio (command + args + env) or remote streamable-HTTP MCP servers, enable/disable/test/remove, persisted owner-only with secret values never returned to the UI. Enabled servers connect per agent turn; their tools join the tool loop as `mcp__<server>__<tool>` for local and cloud models, respecting access modes (Ask approves every call, Approve-for-me asks for MCP calls, Full-Access never asks). Server start/connect failures surface as a clear chat error, never a hang.
- **MCP library:** searchable one-click catalog of popular MCP servers with install commands from each project's own docs — Filesystem, Git, Memory, Sequential Thinking, Fetch, Time, GitHub, Playwright, Chrome DevTools, Context7, Exa, Tavily, Brave Search, Supabase (read-only), Linear, Sentry, Stripe, Cloudflare. Install prompts only for a required key/folder (masked) and writes a real, enabled server entry.
- **Skills + skills library:** named instruction packs (SKILL.md format) stored locally, enable/disable, custom skills, `/name` in the slash popup, matched by description in the system prompt. One-click library install fetches the live SKILL.md from verified public collections (anthropics/skills, obra/superpowers, vercel-labs/agent-skills, mattpocock/skills). Instructions only — companion scripts in a skill folder are not installed.
- **Agent diff preview:** every agent file write/edit now leaves a unified-diff card in chat with **Keep / Revert file** (before-content snapshot survives restarts), in all access modes. Full-Access shows the card after the fact and still never blocks or asks.

### Fixed
- **D2-10 safety filter gaps:** `echo reboot | /usr/bin/env bash` and `echo reboot | su -c sh` are now blocked; `echo reboot | sh -n` (syntax check only) is allowed. Exact cases + neighbors in unit tests and the golden adversarial vectors (83). The filter is now wired into Approve-for-me mode (a match always asks); Full-Access remains unrestricted.
- **D2-11 newly opened tab not saved:** tab session persists immediately when a tab opens instead of after the 400ms debounce, so closing the window right away keeps the tab.
- **N-21 fragile glass test:** focus-ring test asserts behavior (span vs SVG ring) instead of internal variable names a rename would break.
- **D-02 flood speed:** OSC parser fast path for ANSI-colored output (ESC present, no OSC introducer) skips the pending-buffer copy/scan. Measured with the PTY throughput bench (12MB colored flood, median of 3): 15.6 → 17.5 MB/s in the VM; plain `yes` flood is PTY-bound. No marketing speed claim.

## v0.4.6 — 2026-12-23

### Docs
- **README brought up to date with v0.4.5:** removed the stale v0.4.0 "not working yet" table (chat errors, agent "not started", dev4 plans) and replaced it with what v0.4.1–v0.4.5 ship (local Ollama and cloud chat, agent with approval cards, access modes, file tools, saved chats, file tree and git status) plus a short list of what is genuinely still missing. Noted that the `portal-core::safety` command filter exists but is not called by the agent.
- **Version bump to 0.4.6:** bumped 0.4.5 → 0.4.6 in `Cargo.toml` (workspace), `Cargo.lock`, `package.json`, `package-lock.json`, `ui/package.json`, `ui/package-lock.json`, `src-tauri/tauri.conf.json`, and the UI fallback version strings in `ui/src/App.tsx` and `ui/src/api/app.ts`.
- **License:** added the MIT `LICENSE` file (Copyright (c) 2026 Sam Mingus), set `"license": "MIT"` in `ui/package.json` (the Cargo workspace already declared MIT), and linked the LICENSE file from the README License section.

## v0.4.5 — 2026-12-19

### Added
- **Hotfix channel — UI fixes without a new version (Sam, 2026-12-19):** on launch the app checks `hotfix.json` on GitHub main; a newer hotfix id downloads its UI bundle, verifies sha256, and stores it — a toast offers Apply now (reload) or it applies on next restart, with a one-time "Hotfix applied" toast. Bundle loads via a `hotfix://` protocol (CSP stays strict). Publish with `node tools/publish-hotfix.mjs bundle.js "notes"` + push (docs/hotfixes.md). Honest limit, stated in Settings: hotfixes are JS/CSS in the webview — Rust/native fixes still need a release.

### Fixed
- **Model selector dropdown no longer transparent (Sam, 2026-12-19):** the composer model menu (and the access-mode menu + slash popup, same bug) floated over the home screen with home text showing through and overlapping the model names — the WebGL glass refracts the backdrop but does not occlude DOM text behind it. Menus now carry a near-opaque dark-glass background (light-theme variant included), hairline border, deep shadow, higher stacking above the composer/home, denser modal tint + stronger shader frost, a scrollable max-height, and sticky provider group headers (Ollama / Claude / Gemini / Groq / ChatGPT) that stay pinned while scrolling. Long model names ellipsize instead of widening the menu.
- **Pull model pulls what you typed (Sam, 2026-12-19):** Settings → Agent model → **Pull model** used to ignore the field and open the first-run Hermes install overlay. It now trims/validates the typed name (empty field, spaces, and cloud `provider:model` names get an inline hint), streams Ollama `/api/pull` progress inline in Settings (percent + GB, cancel), starts Ollama first if installed but stopped, and on success sets the pulled model as the agent model immediately. No setup overlay. Reinstall/Re-pull under Local AI setup still run the Hermes setup flow.

## v0.4.4 — 2026-12-19

### Added
- **Hugging Face model downloads + Settings cleanup (Sam, 2026-12-19):** Settings → Agent & model → Hugging Face models searches the Hub for GGUF repos, lists single-file quants with sizes, downloads with a progress bar (cancel supported), then imports into Ollama via `ollama create` so the model appears in the composer selector. Optional HF token field for gated repos (stored with the provider keys). Settings reorganized: Agent & model / Appearance / Slash commands up front, everything else (Ollama address, fallback, context/steps/timeout, instructions, shell, shell integration, nano) under a collapsible **Advanced** sub-divider, Updates & about last.
- **Cloud API keys — Claude, Gemini, Groq, ChatGPT (Sam, 2026-12-19):** Settings → Agent & model → Cloud API keys takes a masked key per provider (Claude/Anthropic, Gemini/Google, Groq, ChatGPT/OpenAI) with Save / Test connection / Remove. Keys are stored by the Rust side in `<data_dir>/api-keys.json` (owner-only 0600 on Unix; OS keychain is a later step), never returned to the UI (status is present + last-4 hint), never logged or committed. With a key saved, that provider's models appear grouped in the composer model selector next to Ollama local models (claude-sonnet-4-5/opus/haiku, gemini-2.5-flash/pro, llama-3.3-70b/3.1-8b/gpt-oss-120b on Groq, gpt-5/5-mini/4o; agent-model field also accepts editable `provider:model`). Chat routes by prefix: Anthropic Messages, Gemini streamGenerateContent, Groq/OpenAI chat-completions SSE, all streaming into the same agent tool loop (fenced-JSON protocol, access modes unchanged). SSE delta parsers + model-group logic unit-tested.

### Fixed
- **Composer two-row layout + Full-Access actually unrestricted (Sam, 2026-12-19):** composer is now input on the top row with controls on a second row inside the box — + attach and the access menu bottom-left, model selector and send button bottom-right (was all inline right because a later `flex: 1` overrode the textarea's full-width basis). Full-Access no longer asks or claims path limits: the system prompt is mode-aware (Full-Access = never ask, any path incl. ~/Documents, execute immediately), file-tool path guard allows any path in Full-Access (credential stores .ssh/.aws/.gnupg and secret-named files still refused; Ask/Approve keep working-dir/home guard), and if the model still replies asking permission or claiming a folder is outside the working directory, the loop re-prompts it to act instead of accepting that as the final answer. Regression tests cover per-mode path guard and permission-asking detection.
- **Update banner said "v1.0.0 is out" (Sam, 2026-12-19):** the GitHub fallback scanned the releases list and picked the highest semver, so an ancient Oct 11 pre-release mis-tagged `v1.0.0` (title v0.1.1) outranked v0.4.3 and Download opened that stale release. Signed feed is now authoritative when present — a successful signed check returning nothing newer reports current without consulting the list; the fallback runs only when the signed check throws. Fallback candidates must also be published after the installed version's own release, within a sane version jump (at most one major ahead), and full releases win over pre-releases (pre-releases notify only when no newer full release exists). Regression tests mock the old v1.0.0 tag alongside v0.4.3. Note: 0.4.2 builds carry the buggy fallback, so they need one manual v0.4.3 DMG install (or deletion of the stale v1.0.0 release); 0.4.3+ builds use the signed `latest.json` auto-install path.

## v0.4.3 — 2026-12-19

### Added
- **Signed auto-update is live (Sam, 2026-12-19):** the `TAURI_SIGNING_PRIVATE_KEY` secret is set and release CI signs updater artifacts and publishes `latest.json`, so installed builds auto-download and install updates from the launch banner — quit and relaunch (or Restart to update) applies them. Manual **Check for updates** stays in Settings → Updates & about.

### Changed
- **Update banner auto-downloads (Sam, 2026-12-19):** on launch a prominent glass banner pops up on the main screen (top-center, not Settings) with the new version and its Features/Hotfixes. Signed updates download + install automatically in the background with an animated progress bar, then offer **Restart to update** — quitting and relaunching applies it too. Later dismisses that version; error state offers Retry. Manual **Check for updates** stays in Settings → Updates & about. If the signed feed is unreachable, the banner falls back to a Download button for the GitHub release. `bundle.createUpdaterArtifacts` is back **true**; release CI flips it off with a warning when the `TAURI_SIGNING_PRIVATE_KEY` secret is absent, so unsigned releases keep building. Setup steps in `docs/auto-update.md`.

## v0.4.2 — 2026-12-19

### Added
- **Access modes + composer controls (Sam, 2026-12-19):** composer bottom bar with + file upload (attachments go into chat context), access indicator/menu bottom-left — **Ask for approval** (ask before every command/edit/internet), **Approve for me** (auto-run safe, ask only on destructive/network/sudo patterns), **Full-Access** (unrestricted, never asks) — persisted via auto_get/auto_set, wired into the tool loop; model selector bottom-right lists installed Ollama models and switches the active model.
- **Agent tool loop (Sam, 2026-12-19):** the agent can actually execute now instead of telling the user commands. `chat_send` sends Ollama `tools` (run_command, file_read/list/write/edit) plus a fenced-JSON tool protocol in the system prompt, and plain ```bash blocks from the model are routed through the approval card too. Ask-first shows the glass Run/Deny/Always-run card (`tool_decide` wakes the waiting loop; Always-run remembers the tool kind for the session), auto mode runs without asking. Approved commands execute in the working directory with timeout + stop, stdout/stderr/exit show as a cmd card (Send to terminal included), results feed back to the model, loop capped by max steps. File tools are path-guarded (working dir/home only, secrets/.git/node_modules refused); write/edit show a diff approval. Parser/executor unit tests cover fenced JSON, bash-block fallback, native tool_calls, path guard, and shell capture.

### Fixed
- **Update check now sees pre-releases (Sam, 2026-12-19):** the GitHub fallback used `/releases/latest`, which excludes pre-releases — pre-releases would never notify installed builds. Fallback now scans the releases list (drafts excluded, highest version wins) so pre-releases notify with Features/Hotfixes notes like full releases. Regression tests mock 0.4.1 installed with a newer release published.
- **Update check said "no new releases" with v0.4.1 published (Sam, 2026-12-19):** a null result from the signed updater feed short-circuited to "current" without running the GitHub Releases fallback. Null now falls through to the fallback; only a fallback with nothing newer reports current. Regression tests mock the 0.4.0 -> v0.4.1 payload for both the null and latest.json-404 paths. Note builds stamped 0.4.0 from before the fallback existed cannot self-notify — manual download once, future builds notify.

## v0.4.1 — 2026-12-19

### Fixed
- **Chat replies rendered twice (Sam, 2026-12-19):** streamed reply plus final message both showed. Root cause: `onChatEvent` nulled `streamId` before the final-`message` dedupe read it, so the replace never fired; the stop button had the same bug for partial replies. Event handling extracted to a pure reducer (`ui/src/components/chatStream.ts`) with regression tests (stream+final, stop/partial, second turn, error, approval boundary).
- **Chat backend wired (Sam, 2026-12-19):** `chats_create` (and every chat/git/files/auto invoke) failed with "Command not found" — the UI called dev3/dev4 commands that had no Rust side. Implemented `src-tauri/src/chat.rs` and registered all 12: chats CRUD persisted one JSON per chat under `<data_dir>/chats/` (v0.3.9 files read + normalized), `chat_send` streaming Ollama `/api/chat` with stop + persisted replies, `git_status`, `files_list`, `auto_get/set`, `tool_decide`. Audit: all 30 frontend invokes now match registered handlers. Tool-approval agent loop still pending (no approval events emitted yet). Update check now fails soft with a friendly "No update feed published yet" instead of the raw plugin error while `latest.json` is unpublished.

### Added
- **First-run Ollama + Hermes setup (Sam, 2026-12-19):** on launch the app checks for the Ollama binary, a live `localhost:11434`, and the `hermes3:8b` model. If anything is missing, a full-screen glass setup overlay offers one-click install (consent first — nothing installs silently): macOS downloads the official Ollama app from ollama.com into `~/Applications`, Linux runs the official install script through the pkexec password prompt, then Ollama starts and Hermes 3 8B (~4.7 GB) pulls via `/api/pull` with an animated progress bar (percent + GB, per-step checklist, cancel/retry/skip). Installed-but-stopped Ollama auto-starts quietly when that setting is on; remote Ollama addresses skip local setup. Settings → Agent & model shows live status with Reinstall Ollama / Re-pull model / Refresh.
- **Update notification with release notes (Sam, 2026-12-19):** on launch, a glass notification shows the new version with its Features/Hotfixes notes and Install / Later / View release (Later dismisses that version only). While the signed `latest.json` feed is dormant, the check falls back to the GitHub Releases API and Download opens the release page; Settings → Updates shows the same notes.
- **Auto-update (Sam, 2026-12-19):** `tauri-plugin-updater` + `tauri-plugin-process` wired to GitHub Releases (`releases/latest/download/latest.json`), quiet check 4s after launch with a glass install banner, plus manual **Settings → Updates & about → Check for updates** with install/restart. Release CI signs updater artifacts (macOS `.app.tar.gz`, Linux `.AppImage`) and publishes merged `latest.json` when the `TAURI_SIGNING_PRIVATE_KEY` repo secret is set; until then it builds unsigned installers with a warning so releases keep working. Public key committed in `tauri.conf.json`; private key is not in the repo — setup in `docs/auto-update.md`.
- **Settings reorganized (Sam, 2026-12-19):** fields grouped into Agent & model / Terminal / Appearance / Slash commands / Updates & about; sidebar Settings button is now a glass pill like New chat / Chats / Files.

### Changed
- **Glass is visible on black (Sam, 2026-12-19):** backdrop switched `solid` → `aurora` (black brand surface with subtle orange glow, dot grid and diagonal hairlines the refraction can bend; still unless Animated backdrop is on), dark panel/pane tints lightened (0.5→0.30 / 0.66→0.45), default edge hairline raised (`specular` 0→0.7, shader hairline 0.10→0.20+). Solid pure-black backdrop + 50% black tint + no hairline was why panels read as flat black. Local deviation from the verbatim portal-glass copy, noted in `ui/src/glass/README.md`.

### Added
- **GitHub Actions release workflow (macOS + Linux):** added `.github/workflows/release.yml` (runs on `v*` tag pushes or manual dispatch with a `tag` input) and `dmg`/`app` to `bundle.targets` in `tauri.conf.json` (with the existing `icon.icns`). It builds macOS `.dmg` + zipped `.app` on `macos-latest` (Apple Silicon) and Linux `.deb`/`.rpm`/`.AppImage` on `ubuntu-22.04` (x86_64), then uploads them to the matching GitHub release. macOS builds are not Developer ID signed/notarized yet.
- **Tab/session restore (`session_get` / `session_set` / `term_cwd`):** `portal-core::session` now loads and atomically saves `session.json` (tmp+rename, missing cwds fall back to `startDir`/`$HOME`, split partners are never saved). `term_cwd` reads `/proc/<pid>/cwd` on Linux (`lsof` fallback on macOS). `PortalShell` restores saved tabs and active tab on boot and persists changes (debounced + `beforeunload`).
- **Split panes inherit cwd & focused close:** splitting a terminal (`Ctrl+Shift+D`) opens the right pane in the focused pane's live working directory and shell. `Ctrl+Shift+W` closes the focused pane when split, or the tab when single.
- **Resizable split panes (Brad):** draggable divider between split terminal panes (20–80% clamp, double-click or Enter/Space resets 50/50, arrow keys / Shift+arrows / Home / End, orange highlight on hover/drag/focus); refits xterm through the existing resize path.
- **Terminal search toggles (Brad):** `Aa` (match case, `Alt+C`) and `.*` (regex, `Alt+R`) buttons in the search bar with regex pre-validation ("Invalid regex" state; note uppercase regex classes like `\S`/`\D`/`\W` need `Aa` on because xterm's `SearchAddon` lowercases when case-insensitive).
- **Copy feedback (Brad):** `CopyButton` on command blocks and chat cards briefly shows a check and "Copied" (or "Failed") without shifting layout, still using `writeClipboardText`.

### Fixed
- **macOS "Portal Terminal is damaged and can't be opened" (Gatekeeper):** the macOS `.app` was only linker-signed (ad-hoc on the main binary, bundle resources not sealed), so quarantined downloads were rejected as damaged. `src-tauri/tauri.conf.json` now sets `bundle.macOS.signingIdentity` to `"-"` so Tauri ad-hoc signs the whole bundle, sets `minimumSystemVersion` to `"11.0"`, and lists `icons/icon.icns` in `bundle.icon`. The release workflow now runs `codesign --verify --deep --strict` on the built `.app` (failing the job if it does not verify) and logs `codesign -dv` and `spctl -a -vv`; the `.app.zip` continues to be packed with `ditto -c -k --keepParent`. The macOS builds are still not Developer ID signed or notarized, so first launch needs right-click → Open, Privacy & Security → Open Anyway, or `xattr -dr com.apple.quarantine` (see README).
- **Clipboard across PortalShell (D-01):** `GlassTerminal` (Ctrl+Shift+C / Ctrl+C selection / Ctrl+Shift+V / right-click), Blocks Copy, Chat Copy, and `ChatCards` now use `tauri-plugin-clipboard-manager` (`readClipboardText` / `writeClipboardText`) instead of `navigator.clipboard`, and `GlassTerminal` calls `e.preventDefault()` on Ctrl+Shift+C / Ctrl+C (selection) / Ctrl+Shift+V so WebKitGTK no longer double-pastes.
- **Safety filter wider power-command forms (D-03):** blocks `echo reboot | sh`, `echo reboot | sudo bash`, `ssh localhost reboot`, `at now <<< reboot`, `echo 'reboot' | at now`, and `find … -exec reboot` (pinned in `tests/golden/adversarial.txt`).
- **Docs (D-04):** recorded Timmy's verified PortalShell PSS numbers (software GL, median of 5): 229 MB at 1 terminal and 251 MB at 4 terminals vs v0.3.9's 301 MB and 324 MB (−24% / −23%).
- **README glass version (N-20):** updated the three `glass 0.1.4` references in `README.md` to `glass 0.1.5`.
- **Muted text contrast (Brad, D2-06):** bumped `--pt-fg3` from `#6e6e6e` to `#8a8a8a` (6.08:1 on `#000`, ≥ 4.77:1 on 12% dark tint), White theme to `#585858` (5.41:1 on 12% tint, 4.61:1 worst case over tinted bg3), Warp Dark to `#a0a3a7` (4.71:1), One Dark to `#b3b6b9` (4.71:1), auto-nudged all themes to ≥ 4.5:1 on both base and 12% tinted surfaces, and removed 0.45 opacity dimming on message action links.
- **Settings focus rings (Brad):** all 18 text/select/textarea fields in `SettingsModal` are wrapped in `FocusRing` (native and `?forceSvg`).
- **Session restore close-time flush & StrictMode (D2-01, D2-02, D2-03, D2-04, D2-05, D2-08):** Rust now caches primary tab `termId`s in `AppState` and flushes live `/proc/<pid>/cwd` (`lsof` on macOS) to `session.json` on `WindowEvent::CloseRequested`, `RunEvent::ExitRequested`/`Exit`, and Unix signals (plus UI re-persists on `ready` and command `block` completion). `session.json` writes now use a pid/timestamp-unique temp file with mode `0600` and `fsync`; `resolve_shell` checks the executable bit on restored shells; `PortalShell` restore is React StrictMode-safe, prepends restored tabs if a tab opened before `getSession` resolved, preserves `activeTab` across filtered entries, and sanitizes browser-mock sessions.
- **Safety filter pipe-to-exec forms (D2-07):** blocks `echo reboot | /bin/sh`, `| env sh`, `| busybox sh`, `| xargs sh -c`, `echo poweroff | sudo -i`, and `echo reboot | ssh host`, while allowing `cat shutdown.md | sh -n` (pinned in `tests/golden/adversarial.txt`, 80 vectors).

### Changed
- **Stronger glass refraction (Sam, 2026-12-19):** rim bend at strength 1 raised 14px → 19px (+36%), lens bezel widened ~15%, default chromatic dispersion 0.25 → 0.32 in `ui/src/glass/GlassPanel.tsx`. Centers stay clear (lens profile still falls to ~0 past the bezel); no CSS blur introduced, WebGL2 shader path unchanged. Local deviation from the verbatim portal-glass copy, noted in `ui/src/glass/README.md` for upstream porting.
- **README macOS notes & release asset naming:** README now marks both macOS (Apple Silicon) downloads as "Tested on Mac" (download table and Platforms line), and the Gatekeeper instructions are cut down to the concise path: open the app once, then **System Settings → Privacy & Security → Open Anyway**, with the `xattr -dr com.apple.quarantine` command as a one-line fallback. The README checksums were refreshed to the current `v0.4.0` release assets. The macOS `.app` zip on the `v0.4.0` release was renamed in place from `Portal.Terminal_aarch64.app.zip` to `Portal.Terminal_0.4.0_aarch64.app.zip` (same asset, sha256 `d0b07449…b0683` unchanged).
- **Release workflow:** future macOS builds name the zipped `.app` `Portal.Terminal_<version>_aarch64.app.zip` (version read from `src-tauri/tauri.conf.json`) instead of `Portal.Terminal_aarch64.app.zip`.
- **Release workflow stale cache fix:** the cargo cache restores `target/`, so the Linux collect step's `*.deb`/`*.rpm` globs could pick up old `0.4.0-dev1` packages and re-upload them to the release. The workflow now deletes `target/release/bundle` before `tauri build`, starts from an empty `release-assets/`, and collects only packages matching the current version (exact version delimited by `_`/`-`, so `0.4.0` never matches `0.4.0-dev1`); the job fails if a current-version package is missing.
- **v0.4.0 README & visual assets (Fred):** replaced `README.md` with the v0.4.0 release README (live installer links, sha256 checksums, verified PortalShell numbers, honest v0.4.0 vs upcoming scope, and `.deb` size updated to the released `2.76 MiB`) and added `assets/` (`readme-hero.png`, `social-preview.png`, four live `.deb` screenshots, and `PROVENANCE.md`).
- **Version bump to 0.4.0:** bumped the package version from `0.4.0-dev1` to `0.4.0` in `Cargo.toml` (workspace), `Cargo.lock`, `package.json`, `package-lock.json`, `ui/package.json`, `ui/package-lock.json`, and `src-tauri/tauri.conf.json`, plus the UI fallback/mock version strings in `ui/src/App.tsx` and `ui/src/api/app.ts`. Release installers on the `v0.4.0` GitHub release now carry clean `0.4.0` filenames (e.g. `Portal.Terminal_0.4.0_aarch64.dmg`, `Portal.Terminal_0.4.0_amd64.deb`) instead of `0.4.0-dev1`.
- **Command blocks (Brad):** tighter padding, G2 squircle action links with orange keyboard focus state.

### Tests
- `contrast.test.ts` asserts `--pt-fg3` ≥ 4.5:1, `focus.test.ts` covers all 18 `SettingsModal` fields, and new `dev2-ui.test.ts` covers the split divider, search toggles, and copy feedback (86/86 passing across 9 files).

## v0.4.0-dev1.2 — 2026-12-05

Timmy's QA of 74bcf87 (conditional pass): renderer, safety filter, clipboard, signals,
status bar, docs, and a clean re-bench. Brad's PortalShell and glass 0.1.2–0.1.4 are
now the default UI. Official perf numbers for this tree are in the follow-up commit
after a clean worktree rebuild (see `bench/results/`).

### Added
- Vitest in `ui/` (`npm test`): Brad's glass unit tests ported to `ui/src/glass/__tests__/` (8 files, 69 tests). Blur-scan tests stay in the glass repo; the build still runs `no-blur.mjs`.
- Glass 0.1.5 sync (Brad, Timmy-passed `e991481`): tint coverage now lives in one constant
  (`ui/src/glass/tint.ts`, `TINT_COVERAGE`) that the shader is generated from. No visual change from 0.1.4.
- `chats_get` includes `pending: ChatEvent[]` (unresolved approval / diff cards) so
  reopening a chat restores them; the browser mock returns them.
- Browser mock (`ui/src/api/mock.ts`): `chat_send` returns a plain `{onmessage}` object
  (the real `Channel` throws outside Tauri) and emits events, including `context`, only
  after `onmessage` can be attached; `git_status` reports three fake changes.
- Adversarial safety vectors (`crates/portal-core/tests/golden/adversarial.txt`) as a
  golden test, plus wrapper and perf tests in `tests/safety_golden.rs`.
- `tauri-plugin-clipboard-manager` with a minimal capability
  (`clipboard-manager:allow-read-text` / `allow-write-text`).
- Brad's PortalShell is the default UI (`?ui=dev1` keeps Greg's App for benches).
- **Liquid Glass sync, portal-glass 0.1.2 → 0.1.4** (`ui/src/glass/` is a verbatim copy of portal-glass
  `2b239bd`, 0.1.4-proto). Still no CSS blur anywhere: no `backdrop-filter`, `filter: blur`, drop-shadow filter or
  SVG blur. The build's `no-blur` check passes.
  - **G2 squircle corners (0.1.2–0.1.3).** Every panel, button, field, chip and menu has curvature-continuous
    corners instead of circular ones. The same shape is used in all three places:
    - the WebGL2 shader: a superellipse SDF with `n = 2 + 2.5·s`, default smoothing 0.6;
    - native CSS `corner-shape: superellipse(...)` where the engine supports it;
    - an SVG path (`clip-path: path()`) everywhere else.
    Pills (Send, chips) are true stadiums on every path. Radius tokens: `--radius-xs … --radius-pill`.
  - **Solid black background, no glint (0.1.2).**
    - The backdrop is solid `#000`, with no glow, gradient or aurora (aurora is opt-in only).
    - The shader and fallback no longer draw a specular highlight, sheen, caustic, directional inner shadow or
      top gloss. Edges read through refraction, a uniform faint edge darkening and a thin neutral hairline.
    - Orange `#FF7A1A` is only for accents: the active tab, cursor, focus rings, primary buttons and selection.
  - **On-accent contrast (0.1.3).**
    - Text and icons on orange fills (New chat, Send, Run) use `--on-accent`, near-black `#0A0A0A` on brand
      orange. That measures 7.75:1 in WebGL and 6.96:1 in the fallback; white was 2.6:1 and failed WCAG AA.
    - Solid tints (alpha above 0.75) now draw as the exact tint colour in WebGL, so primary buttons are brand
      orange rather than brown.
  - **Click targets match the shape (0.1.3).** Chrome/WebKit paint `corner-shape` but hit-test the box. Each
    squircle now also gets a matching `clip-path` (an even-odd clip on glass fallback panels, so the drop shadow
    survives), so clicks in a corner outside the curve no longer reach the element.
  - **Keyboard focus rings (0.1.4, WCAG 2.4.7).**
    - A 2px accent ring follows the G2 shape on the native `corner-shape` path and the SVG path alike.
    - It appears when a text field inside the host is `:focus-visible`, and has `pointer-events: none`.
    - Hosts: sidebar search, chat rename, chat title, command palette, composer and terminal search.
    - The composer and terminal search use `focusRing` on `GlassPanel`.
    - Inputs are clipped to their shape, so an outline can't show. The other fields are wrapped in the new
      `ui/src/components/FocusRing.tsx`, which applies `useFocusRing` with the field's own radius token.
  - **`?forceSvg` test hook (0.1.3).** `?forceSvg` (or `?squircle=svg`, or `squircle="svg"` on the provider)
    forces the SVG squircle path in engines that support `corner-shape`, so both paths can be checked in one
    browser. `data-squircle` on `.pg-root` and on each host shows the path in use.

### Fixed
- **M1:** With no hardware GL the xterm renderer is DOM, not canvas. WebGL is used only
  when `hardwareGl` is true and the pane is visible (context budget 6). `PORTAL_RENDERER`
  still overrides. Context loss falls back to DOM. `mirrorTo` returns null on DOM, so
  there is no glass terminal texture on software GL.
- **M2:** Power-rule wrappers (`bash -c "reboot"`, `sudo -u root reboot`, `env X=1 reboot`,
  `{ reboot; }`, and the rest of Timmy's cases) are blocked again. `git clean --force`,
  `kill -- -1` and `chmod 000 -R ~` are blocked. `| python3 -m json.tool`, `| perl -pe`
  and `echo shred` are no longer false positives.
- **M3:** Copy/paste goes through the clipboard plugin; `preventDefault` on Ctrl+Shift+V
  so WebKit's native paste does not double it. Right-click paste and the first
  Ctrl+Shift+C work in the `?ui=dev1` App under Xvfb (clipboard.py / clipboard2.py, all
  cases). The default PortalShell failed those same Xvfb tests (pastes empty — likely
  focus, Split view + composer); a real-desktop confirmation of PortalShell paste is
  still needed.
- **L5:** SIGTERM / SIGHUP / SIGINT to the main process call `kill_all` (SIGHUP to each
  shell, 2 s SIGKILL backstop). Plain background jobs die with the shell. Jobs that
  `trap "" HUP` can outlive the first hangup until the backstop. SIGKILL to the main
  process cannot be caught, so those jobs can leak.
- **L6:** The status bar shows the current tab's last command (per-tab blocks).
- **L7:** Stale comment at `commands.rs:123` removed.
- README / L3 / L4: data path (see below), Ctrl+\` toggles Chat ↔ Split, Ctrl+Shift+W
  needs terminal focus.

### Changed
- Text-field focus no longer uses each input's own outline, which the squircle clip hid. Rings come from the
  shared glass layer (`FocusRing.tsx` / `GlassPanel focusRing`). Settings form inputs keep their 1px border-colour
  change on focus.
- `git_status` and `files_list` paths are relative to `cwd` with `/` separators on every
  OS (documented in ARCHITECTURE.md §3 and the TS types).
- Default UI is PortalShell. Default view is Split (chat above a terminal) when nothing
  is stored; `PORTAL_START_VIEW` still wins on a fresh profile. PortalShell always
  spawns a first (hidden, in Chat view) terminal tab, so "idle chat" memory is not
  comparable to v0.3.9 or to `?ui=dev1` App, which opens no PTY until Ctrl+Shift+T.

### Perf (official same-session re-bench; details in bench/results/dev1.2-8fb706c.md)

The 128.7 MB idle / 162 MB 4-tab PSS numbers in the dev1 entry were not reproducible
with the app running alone — they were PSS sharing with another WebKit process
(confirmed again this session: idle PSS 184.1 MB alone, 132.9 MB with a second
WebKitGTK instance; RSS unchanged). Honest standalone figures for 74bcf87 (Timmy,
software GL, median of 5): idle **172 / 334** PSS/RSS vs v0.3.9 271 / 605 (**−37% PSS**);
4 terminals **204 / 387** vs 309 / 686 (**−34% PSS**). 74bcf87's canvas auto-renderer
on software GL *regressed* new-tab (0.152 vs 0.119 s), typing p95 (9–12 vs 3–5 ms)
and flood-to-sentinel (`yes` 0.377 vs 0.208 s, `seq` 1.985 vs 1.396 s). Forcing DOM
turned those into wins; dev1.2 makes DOM the software-GL default.

Official table, 2026-12-05, America/New_York, same session, software GL, median of 5,
dev1.2 running alone (0 other WebKit processes at start). Comparable column is Greg's
`?ui=dev1` App (no PTY until Ctrl+Shift+T). The shipping PortalShell always spawns a
first tab even in Chat view, so its idle PSS is higher (~223 MB) and is not in this
table; see the results file.

| Metric | v0.3.9 | dev1.2 App (`?ui=dev1`, DOM) |
|---|---|---|
| Cold start → window mapped | 0.322 s | **0.134 s** |
| Cold start → first prompt | 0.652 s (UI-ready + tab) | **0.765 s** (`startup_prompt.py`) |
| Ctrl+Shift+T → prompt | 0.105 s | **0.091 s** |
| Idle chat, PSS / RSS | 279.2 / 603.7 MB | **184.2 / 335.8 MB (−34% PSS)** |
| 1 terminal PSS | 296.0 MB | **193.2 MB** |
| 4 terminals PSS / RSS | 318.8 / 684.8 MB | **201.5 / 374.0 MB (−37% PSS)** |
| After 2M-line flood PSS | 388.4 MB | **286.2 MB** |
| `yes \| head 200000`, shell side | 0.105 s | **0.062 s** |
| `seq 2M`, shell side | 1.225 s | **1.132 s** |
| Typing median / p95 | 1.95 / 4.27 ms | 2.16 / **3.10 ms** |
| Flood to sentinel, `yes` 200k / `seq` 2M | 0.214 / 1.441 s | **0.196 / 1.332 s** |
| Packages | .deb 72.4 MiB; AppImage 104 MiB | **.deb 2.92 MiB; .rpm 2.93 MiB; AppImage 89.96 MiB** |

Honest leftover vs v0.3.9: typing median is 0.21 ms higher. The 74bcf87 canvas
regressions (new tab, typing p95, `yes` / `seq` flood) are gone. First-prompt uses
different methods on the two apps, so it is not a clean win/loss.

### Not done (accepted or still open)
- Single-instance lock and env token scrub were deliberately skipped (Sam's call).
- Safety known gaps, same as v0.3.9: `truncate`, `mv ~/.ssh`, perl unlink, eval / base64.
- `log::info!` still goes nowhere (no logger initialised).
- macOS WebKit data path unverified.
- Backtrack-limit fail-closed at around 10k separators (~20k fails closed in debug).

## v0.4.0-dev1.1 — 2026-12-05

Follow-up on dev1 for Brad's integration and for macOS (now in scope alongside Linux; Windows is out).

### Added
- Sam's confirmed v0.3.9 app icon, regenerated with `npx tauri icon` (including `icon.icns` for macOS).
- Planned dev3/dev4 TypeScript types and in-browser mocks (no Rust yet): `chats_list`, `chats_create`,
  `chats_get({chatId})` → `{id, title, createdAt, updatedAt, messages}`, `chats_rename`, `chats_delete`,
  `chat_send({chatId, text, attachments?})` → `Channel<ChatEvent>` (`stream|message|approval|running|done|error|context|fallback`),
  `chat_stop({chatId})` → `boolean`, `tool_decide({id, decision: 'approve'|'deny', remember?})`,
  `git_status({cwd})` → `{branch, ahead, behind, dirty, files}`,
  `files_list({cwd, path?})` → one directory level (lazy, expand on demand),
  `auto_get` / `auto_set({mode: 'ask'|'auto'})` (browser mock persists in localStorage; default `ask`).
  In `auto` mode, safety-filter hits still emit an `approval` ChatEvent — the UI must never auto-approve itself.
  See ARCHITECTURE.md §3 and `ui/src/api/types.ts`.

### Fixed
- StrictMode: xterm 5.5 dispose is deferred one tick so the Viewport `setTimeout(0)` from `open()`
  does not throw on `.dimensions`.
- Early-ack gap: PTY frames that arrived before `term_create` resolved were never acked
  (`session?.ack` was a no-op). Unacked bytes are now accumulated and flushed when the session exists.

### Changed
- Platforms: Linux and macOS are in scope; Windows is out. Linux-only paths (bundle targets, benches,
  `hardware_gl` probe, data-dir docs) are listed in ARCHITECTURE.md §8; not all are fixed yet.
  Default shell resolution already follows `$SHELL`, so macOS launches zsh.

## v0.4.0-dev1 — 2026-12-05

First milestone of the Tauri 2 + Rust + React rewrite. Core terminal only; chat/AI is a placeholder until dev4.

### Added
- Tauri 2 app shell (`src-tauri/`) and a pure-Rust core crate (`crates/portal-core/`).
- Rust PTY backend on portable-pty: spawn the user's shell, write, resize, kill, many sessions. No Python.
- Output streaming: 4 ms / 256 KiB batches as raw binary channel frames, OSC 133 markers delivered
  exactly at their byte position, ack-based backpressure (1 MiB / 256 KiB watermarks).
- bash/zsh/fish shell integration ported from pty_bridge.py (bash verified; zsh/fish untested here).
- React/TS/Vite UI with xterm.js 5.5: WebGL renderer on hardware GL for visible panes (context
  budget 6, falls back to canvas on context loss), canvas on software GL, DOM last; fit + search addons.
- Tabs (Ctrl+Shift+T from anywhere, Ctrl+Shift+W), chat/split/terminal views (Ctrl+`), copy/paste
  keys and right-click like v0.3.9, OSC title in tab, last-command status from OSC 133.
- Zoom: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 (Electron gave v0.3.9 this via its View menu), persisted.
- `settings_set` (v0.3.9 settings:set clamps, atomic save, unknown keys kept).
- New settings: `layout` = `stacked` (default, like v0.3.9) | `side`; `glass` = `auto` (default) | `on` | `off`
  for Brad's Liquid Glass (`auto` lets the UI fall back to the plain renderer when performance is bad).
- `app_info` command (version, data dir, default shell, `hardwareGl`, QA env `PORTAL_START_VIEW`/`PORTAL_RENDERER`).
- Glass hook for the UI: `XtermBundle.mirrorTo(canvas2d)` / `refresh()`.
- Agent command safety filter ported early to `portal-core::safety` with fancy-regex (v0.3.9's
  look-ahead pattern does not compile with the `regex` crate), tested against Timmy's golden vectors.
- PARITY.md (tracker over the teammate checklist and Timmy's QA inventory), ARCHITECTURE.md, bench/.
- Bundles: deb 2.4 MiB, rpm 2.4 MiB, AppImage 89 MiB (v0.3.9: deb 72 MiB, AppImage 104 MiB).

### Fixed (v0.3.9 bugs from Timmy's BUGS.md)
- B-01: reloading the UI leaked PTYs. Sessions are now killed and reaped on every page load.
- B-04: the safety filter blocked harmless commands that mention reboot/shutdown (`cat shutdown.txt`).
- B-05 (part): the filter now blocks `curl … | sh`, `git reset --hard`, `git clean -f`, `git push --force`,
  quoted `rm -rf "/…"`, `shred`, `kill -9 -1`, `chmod -R 000 ~`. (Wired into the agent in dev4.)
- B-06: regex engine portability (fancy-regex).
- B-16: no `--no-sandbox`, no forced software GL.

### Changed
- Default view is the terminal while chat is a stub (v0.3.9 opened chat). `PORTAL_START_VIEW=chat` restores the old start.
- Ctrl+Shift+R reloads the UI (v0.3.9: Ctrl+R from the hidden View menu, which also stole bash's reverse search).
- Data stays in `~/.config/Portal Terminal/` (same as v0.3.9, so settings carry over).

### Perf (corrected 2026-12-05; see bench/results/baseline-2026-12-05.md)
The original 128.7 / 162 / 229 MB PSS figures were not reproducible with dev1 running
alone — they were PSS sharing with another WebKit process. Honest standalone numbers
(Timmy, software GL, median of 5, canvas auto-renderer): idle **172 / 334** PSS/RSS
(v0.3.9 271 / 605, **−37% PSS**); 4 terminals **204 / 387** (v0.3.9 309 / 686, **−34% PSS**);
after a 2M-line flood 276 PSS. Launch → window 0.41 → 0.16 s; launch → first prompt
0.93 → 0.84 s. Canvas on software GL *regressed* new-tab (0.152 vs 0.119 s), typing p95
(9–12 vs 3–5 ms), and flood-to-sentinel (yes 0.377 vs 0.208 s, seq 1.985 vs 1.396 s).
With `PORTAL_RENDERER=dom` those were wins; dev1.2 makes DOM the software-GL default.

Older history (v0.3.9 and earlier): [CHANGELOG-0.3.x.md](CHANGELOG-0.3.x.md).
