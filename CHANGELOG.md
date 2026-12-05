# Changelog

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

### Perf (same box, Timmy's bench; details in bench/results/baseline-2026-12-05.md)
- Idle PSS 273.5 → 128.7 MB; 4 terminals 310 → 162 MB; after a 2M-line flood 390 → 229 MB.
- Launch → window 0.41 → 0.17 s; launch → first prompt 0.85 → 0.76 s.
- Regression: Ctrl+Shift+T → prompt 0.119 → 0.177 s (to profile in dev2). Typing latency not measured yet.

Older history (v0.3.9 and earlier): [CHANGELOG-0.3.x.md](CHANGELOG-0.3.x.md).
