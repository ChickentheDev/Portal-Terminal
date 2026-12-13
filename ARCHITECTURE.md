# Portal Terminal v0.4 architecture

v0.3.9 was Electron + vanilla JS + a Python PTY bridge. v0.4 is **Tauri 2 (Rust) + React/TypeScript/Vite**.
The UI holds no secrets and makes no network calls; everything privileged runs in Rust.

**Platforms:** Linux and macOS are in scope. Windows is out (`PtyManager::spawn` returns a
clear error; no ConPTY work is planned). On macOS the default login shell is zsh; resolution
is still requested shell → settings.shell → `$SHELL` → `/bin/bash` (which exists on both, but
`$SHELL` is what actually picks zsh). See §8 for Linux-only paths not yet ported.

## 1. Layout

```
Cargo.toml                 workspace: crates/portal-core, src-tauri (edition 2021, MSRV 1.85)
crates/portal-core/        pure Rust, no GUI deps: unit + integration tests run headless
  src/pty.rs               PtyManager: sessions, reader + coalescer threads, flow control, kill/reap
  src/osc133.rs            streaming OSC 133 parser (A/B/C/D;code/E;cmd), byte offsets for splitting
  src/shell_integration.rs bash --rcfile / zsh temp ZDOTDIR / fish --init-command (port of pty_bridge.py)
  src/settings.rs          v0.3.9 settings.json schema + clamps, unknown keys kept, apply_patch, atomic save
  src/session.rs           session.json parse/sanitize (tab restore, dev2 wiring)
  src/safety.rs            run_command blocklist (fancy-regex), legacy + fixed lists (dev4 wiring)
  src/paths.rs             data dir = $PORTAL_DATA_DIR or dirs::config_dir()/Portal Terminal
  tests/                   pty_sessions.rs (real PTYs), safety_golden.rs (Timmy's vectors)
  examples/pty_throughput.rs  headless throughput bench
src-tauri/                 thin adapter: Tauri commands/channels -> portal-core
  src/main.rs              AppState, plugins, page-load reaping, exit cleanup
  src/commands.rs          every #[tauri::command]
  tauri.conf.json          window, CSP, bundle (deb/rpm/AppImage today; dmg/app still to add), resources
shell-integration/         bash-init.sh, bash.sh, zsh.sh, fish.fish (verbatim from v0.3.9), bundled as a resource
ui/                        React 18 + Vite 6 + TS 5.6
  src/api/                 THE contract: types.ts (TS mirror of Rust), terminal.ts, app.ts, transport.ts, mock.ts
  src/terminal/            xterm factory (renderer policy, glass mirror hook), themes
  src/components/          TerminalPane (Greg) + Brad's UI components
  src/glass/               Liquid Glass (Brad, WebGL2)
  scripts/no-blur.mjs      build fails on backdrop-filter / blur(
bench/                     perf scripts + results (see bench/README.md)
tools/gen_parity.py        regenerates PARITY.md
```

Planned Rust modules (milestone): `git.rs` with **git2** (dev3: status chip, diff, /pr helpers),
`files.rs` + **notify** watcher (dev3: file tree), `ollama.rs` with **reqwest** streaming NDJSON on
**tokio** (dev4: chat, pull progress, fallback chain, host normalization), `agent.rs` (dev4: tool loop,
approvals, `safety.rs`), `chats.rs` (dev4). dev1 needs no async runtime of its own: PTY I/O is
blocking threads (one reader + one coalescer per session), which is simpler and lower-latency
than async for a PTY fd. tokio arrives with reqwest in dev4 (Tauri already embeds one).

## 2. Terminal output path (the hot path)

```
shell -> PTY master -> reader thread (read 64 KiB) --sync_channel(64)--> coalescer thread
      -> OSC 133 parse with offsets -> split frame at marker boundaries
      -> Channel<InvokeResponseBody::Raw>  (bytes, arrives in JS as ArrayBuffer)
      -> Channel<TermEvent> JSON            (osc markers, exit)
UI: term.write(Uint8Array, () => term_ack(bytes))
```

- **Batching**: the coalescer flushes after **4 ms** or **256 KiB**, whichever first. Interactive
  echo goes out in <= 4 ms; a flood becomes ~250 frames/s instead of thousands of IPC messages.
- **Binary payloads**: raw channel bodies, no base64, no JSON, no UTF-8 decode in Rust (split
  UTF-8 sequences are xterm's job, like v0.3.9 which sent Buffers).
- **OSC ordering**: a frame is split at each OSC 133 marker so `osc` events arrive exactly between
  the bytes before and after the marker (v0.3.9 only promised "after its chunk").
- **Backpressure**: opt-in (`flowControl`, default on). The backend counts unacked bytes; above
  **1 MiB** the coalescer stops sending, the reader blocks on the bounded channel, the PTY buffer
  fills and the shell blocks on write: the kernel throttles `yes`, memory stays flat. The UI acks
  in xterm's write callback (after parsing); below **256 KiB** sending resumes. v0.3.9 had no
  backpressure (renderer could fall seconds behind).
- **Kill/reap**: `term_kill` = SIGHUP, then SIGKILL after 2 s if still alive; the child is waited
  on so there are no zombies. All sessions are killed on app exit **and on webview reload or
  navigation** (`on_page_load` Started), which fixes v0.3.9's reload leak (B-01). SIGTERM / SIGHUP / SIGINT
  sent to the app alone also hang up every session (bash forwards SIGHUP to its background jobs) and exit
  through Tauri (`main.rs install_signal_handler`, QA L5). SIGKILL of the app cannot be caught.
- **Env**: v0.3.9 scrub (npm_*, INIT_CWD, NODE, ELECTRON_*), TERM=xterm-256color, COLORTERM=truecolor,
  PORTAL_SHELL_INTEGRATION/PORTAL_INTEGRATION_DIR when integration is on.
- **Shells**: requested shell if it exists, else settings.shell, else $SHELL, else `/bin/bash`.
  `$SHELL` is `/bin/zsh` on a default macOS install, so zsh is what actually launches there. bash gets
  `--rcfile bash-init.sh -i` (sources ~/.bashrc first), zsh a temp ZDOTDIR that symlinks the user's
  dotfiles (deleted when the session ends), fish `--init-command`. Unknown shells run `-i` and the UI
  falls back to the keystroke tracker (dev2).

## 3. Typed command/event contract (dev1)

TS types: `ui/src/api/types.ts` (the `Commands` map is the whole surface). Wrappers: `ui/src/api/terminal.ts`
(`createTerminal(args, {onData, onEvent}) -> TermSession {id, shell, pid, integrated, write, writeBinary,
resize, ack, kill}`, `listTerminals()`), `ui/src/api/app.ts` (`getSettings`, `setSettings`, `getAppInfo`,
`setZoom`, `DEFAULT_SETTINGS`). Outside Tauri, `mock.ts` + localStorage settings make the UI run in a browser.

| Command | Args | Returns | Replaces |
|---|---|---|---|
| `app_info` | - | `AppInfo {version, coreVersion, platform, dataDir, defaultShell, shellIntegrationDir, startView, renderer, hardwareGl}` | (new) |
| `settings_get` | - | `Settings` | settings:get |
| `settings_set` | `{patch: Partial<Settings>}` (null resets a key) | `Settings` (normalized, saved) | settings:set |
| `term_create` | `{args: {cols, rows, cwd?, shell?, flowControl?}, onData: Channel<ArrayBuffer>, onEvent: Channel<TermEvent>}` | `SpawnResult {id, shell, pid, integrated}` | term:create |
| `term_write` | `{id, data: string}` | `void` | term:write |
| `term_write_binary` | `{id, data: number[]}` | `void` | (xterm onBinary) |
| `term_resize` | `{id, cols, rows}` | `void` | term:resize |
| `term_kill` | `{id}` | `boolean` | term:kill |
| `term_ack` | `{id, bytes}` | `void` | (new, flow control) |
| `term_list` | - | `SessionId[]` | (new) |
| `ui_set_zoom` | `{factor}` (0.25..5) | applied factor | Electron View menu zoom |

Events (per session channels, no global events in dev1):
`onData`: `ArrayBuffer` frames. `onEvent`: `{type:'osc', event: {kind:'A'|'B'|'C'} | {kind:'D', code: number|null} | {kind:'E', command: string}}`
or `{type:'exit', code: number|null}` (once, last).

`Settings` = v0.3.9 keys (host, model, ctx, maxSteps, timeout, theme, accent, termFontFamily,
chatFontFamily, chatFont, startDir, instructions, snippets, termFont, shell, autoOllama,
nanoComplete, shellIntegration, projectContext, fallbackEnabled, fallback) plus v0.4
**`layout: 'stacked' | 'side'`** (default stacked) and **`glass: 'auto' | 'on' | 'off'`** (default auto).
Unknown keys survive a round trip.

Later milestones (names and TypeScript types are fixed now so Brad can mock them; Rust is not
wired yet, mocks live in `ui/src/api/mock.ts`, wrappers in `ui/src/api/chats.ts` and `ui/src/api/files.ts`):

dev2: `session_get/session_set`, `defaults_get`; `term_search` stays in xterm.

dev3:

| Command | Args | Returns |
|---|---|---|
| `git_status` | `{cwd}` | `{branch, ahead, behind, dirty, files: [{path, status}]}` where `status` is `M`/`A`/`D`/`R`/`?` (`dirty` is the changed-file count). `path` is relative to `cwd`, `/` separators on every OS. |
| `git_diff` / `git_pr` | (still TBD) | |
| `files_list` | `{cwd, path?}` | one directory level: `FileEntry[]` = `[{name, path, kind: 'file' or 'dir', size?, ignored?}]`. Lazy: omit `path` (or pass `''`) for the root of `cwd`; expand a directory by calling again with that entry's `path`. Entry `path`s are relative to `cwd` with `/` separators on every OS, the same form as `git_status` file paths, so the two can be matched (git badges, folder dots). |
| `files_read` / `file_read_text` | (still TBD) | |
| dialog pickers | | |

dev4:

| Command | Args | Returns |
|---|---|---|
| `chats_list` | - | `ChatSummary[]` (`{id, title, updatedAt}`) |
| `chats_create` | `{title?}` | `ChatSummary` |
| `chats_get` | `{chatId}` | `Chat` = `{id, title, createdAt, updatedAt, messages: ChatMessage[], pending: ChatEvent[]}`. `pending` holds the unresolved `approval` events (command / edit / write cards) of a turn that is waiting on the user, so reopening the chat restores them; answer each with `tool_decide`. `[]` when nothing waits. |
| `chats_rename` | `{chatId, title}` | `ChatSummary` |
| `chats_delete` | `{chatId}` | `boolean` (false if the chat did not exist) |
| `chat_send` | `{chatId, text, attachments?, onEvent: Channel<ChatEvent>}` | `void` (stream started). The TS wrapper `chatSend(...)` returns the `Channel<ChatEvent>`. |
| `chat_stop` | `{chatId}` | `boolean` (true if a running turn was stopped) |
| `tool_decide` | `{id, decision: 'approve' or 'deny', remember?: boolean}` | `void` |
| `auto_get` | - | `{mode: 'ask' or 'auto'}` (default `ask`) |
| `auto_set` | `{mode}` | `{mode}` (persisted; browser mock uses localStorage) |
| `ollama_status` / `models` / `pull(Channel<PullProgress>)` / `delete` | | |
| `models_agents` | | |

`ChatEvent` (in stream order):
`{type:'context', text}` · `{type:'stream', delta}` · `{type:'message', message: ChatMessage}` ·
`{type:'approval', id, kind:'command', command}` · `{type:'approval', id, kind:'edit' or 'write', path, lines}` ·
`{type:'running', command: string|null}` · `{type:'fallback', model}` · `{type:'error', message}` · `{type:'done'}`.

`ChatMessage` = `{role:'user'|'ai', text, ...}` or `{role:'cmd', command, code, ms, output?}`.
`ChatAttachment` = `{name, mime?, data?}`.

Browser mock (`ui/src/api/mock.ts`, outside Tauri only): `chat_send` returns a plain `{onmessage}` object (the real `Channel` throws without Tauri) and emits its first event (`context`) on a later task, so a caller that assigns `onmessage` right after `chatSend()` sees every event; mentions of run/build/test/git or edit/fix raise an `approval` that stays in `chats_get().pending` until `tool_decide`; `git_status` reports three fake changes.

**Auto mode vs approvals:** `auto` means the agent may run ordinary tools without asking first.
Anything the safety filter flags still emits an `approval` ChatEvent, in both `ask` and `auto`
mode. The UI must never auto-approve that card itself; only an explicit `tool_decide` from the
user (or a remembered allow already stored on the backend) may proceed.

Mapping from every v0.3.9 channel: PARITY.md "IPC map".

## 4. UI terminal layer (ui/src/terminal/xterm.ts)

Versions: @xterm/xterm 5.5.0, addon-webgl 0.18.0, addon-canvas 0.7.0, addon-fit 0.10.0, addon-search 0.15.0.

- Renderer policy (dev1.2, Timmy's QA M1): WebGL only when `app_info.hardwareGl` (WebKitGTK masks the GL
  renderer string), only for **visible** panes (`setVisible(false)` drops the context), within a page-wide
  budget of **6** xterm contexts (browsers cap ~16; glass needs its own). **Everything else is the DOM
  renderer**: no hardware GL, budget exhausted, hidden pane, or `onContextLoss` (WebGL -> DOM, not canvas).
  The canvas addon is used only when forced: `PORTAL_RENDERER=canvas|dom|webgl` / `?renderer=` still override.
  Why: on software GL the canvas renderer was slower than v0.3.9's DOM renderer (flood +42..81%, new tab +28%,
  typing p95 ~3x); DOM beat v0.3.9 on all of them. Consequence for the glass: `mirrorTo()` returns `null` on
  the DOM renderer, so there is no terminal texture behind overlays on software GL (glass `auto` is plain there anyway).
- Clipboard (dev1.2, M3): `ui/src/api/clipboard.ts` wraps `tauri-plugin-clipboard-manager`
  (`clipboard-manager:allow-read-text` + `allow-write-text` only; `navigator.clipboard` in the browser preview).
  WebKitGTK's `navigator.clipboard` needs a user activation that a key handler or `contextmenu` event does not
  provide. Ctrl+Shift+C/V call `preventDefault()` so WebKit's native paste does not double the text; the
  `contextmenu` listener is removed on unmount (StrictMode mounts twice on the same element).
- Glass hook: `XtermBundle.mirrorTo(canvas2d, onCopied?)` copies the xterm canvases into a 2D canvas
  **synchronously inside `term.onRender`** (the WebGL drawing buffer is valid only then, since
  `preserveDrawingBuffer` is false); returns a disposer, or `null` on the DOM renderer. `refresh()`
  forces a repaint (and a copy). Copies happen only while a mirror is attached.
- StrictMode: `TerminalPane` defers `term_create` by one macrotask, so the dev double mount
  cancels the first spawn; a reply that lands after unmount is killed. xterm dispose is also
  deferred one tick (`createXterm` and the pane cleanup) so xterm 5.5's Viewport `setTimeout(0)`
  from `open()` does not throw on `.dimensions`. Frames that arrive before the session exists
  accumulate an unacked byte count and flush it once `term_create` resolves (early-ack gap).
  `main.tsx` uses StrictMode.
- Shortcuts in the capture phase (beat xterm like Electron's menu accelerators did): Ctrl+Shift+T,
  Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 (zoom level n, factor 1.2^n, persisted), Ctrl+Shift+R reload.
  In-terminal (xterm key handler): Ctrl+`, Ctrl+Shift+W, Ctrl+Shift+C/V, Ctrl+C with selection, right-click.

## 5. Liquid Glass plan (for Brad)

- No `backdrop-filter`, no `filter: blur` anywhere: enforced by `ui/scripts/no-blur.mjs` in `npm run build`.
- One WebGL2 canvas behind the UI renders the background scene; glass panels are rounded-rect SDFs
  in a fragment shader: refraction offset by the SDF normal, a separable Gaussian/Kawase blur done in
  shader passes over a downsampled (1/4) framebuffer, specular rim, tint from the theme. DOM panels
  stay transparent on top with their positions sent as uniforms (ResizeObserver + rAF, no per-frame
  layout reads).
- Content behind glass (the terminal) comes from `mirrorTo()`, uploaded with `texSubImage2D` only on
  dirty frames. Render on demand (dirty flag), not a constant 60 fps loop: idle CPU ~0.
- `settings.glass`: `off` = no WebGL glass, flat CSS tints; `on` = always; `auto` = start on, drop
  to `off` behavior for the session when frame time p95 > ~20 ms over a window, or when WebGL2 is
  missing, the context is lost, or `prefers-reduced-motion`. Handle `webglcontextrestored`.
- WebGL context budget: glass 1-2, xterm <= 6 (visible panes only).
- Software GL (Xvfb, VMs, `hardwareGl: false`): `auto` should resolve to the flat fallback.

## 6. WebKitGTK notes (Linux)

- webkit2gtk-4.1 2.54 on the box. WebGL2 works under Xvfb with Mesa llvmpipe.
- Under Xvfb: `WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11`; **never** `LIBGL_ALWAYS_SOFTWARE=1`
  (blank window). Some NVIDIA + Wayland setups need `WEBKIT_DISABLE_DMABUF_RENDERER=1` too: candidate
  for the launcher.
- Masked GL renderer string ("Apple GPU"): detect GPU on the Rust side (`hardwareGl`).
- Target `safari15` in Vite; avoid very new CSS (`color-mix()` needs WebKitGTK >= 2.38, fine on 4.1 distros).
- localStorage is a new origin (tauri://localhost), so v0.3.9's Chromium localStorage (`view`, `termHeight`) is not migrated; defaults apply.
- `navigator.clipboard.readText` may prompt or fail on WebKitGTK; dev2 adds the clipboard plugin if needed.
- WebKit's own process tree (WebKitWebProcess, WebKitNetworkProcess) counts toward memory (the bench includes it).
- A plain `cargo build` of src-tauri needs `--features custom-protocol` to embed ui/dist; without it the app loads the Vite dev URL.

## 7. Security

Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost`), no remote content, no secrets, capabilities
limited to `core:default` for the main window, WebKit sandbox kept on. The agent safety filter is a blocklist
(approval prompt is the real control). Power words (`shutdown reboot halt poweroff`) are matched in command
position, through wrappers (`sudo -u root`, `env X=1`, `timeout 5`, `xargs`, `busybox`, `time`, `nice`...), after
`then`/`do`/`{`/`(`/`$(`, and inside `sh -c "..."`, so `cat shutdown.txt` and `echo reboot` pass while
`bash -c "reboot"` does not. `curl | python3 -m json.tool` / `perl -pe` / `node -e` pass; an interpreter that
reads its script from stdin (`| python3`, `| python3 -`, `| node`) does not. `tests/golden/adversarial.txt`
(Timmy's QA probes) pins all of it; the five known gaps (truncate, `mv ~/.ssh`, perl unlink, `eval` string
tricks, base64) stay open exactly as in v0.3.9. A command with ~10k separators hits the regex backtrack limit
and fails closed.

## 8. Platforms and Linux-only paths

Linux and macOS are in scope; Windows is out. The items below are Linux-only or Linux-centric
today. They do not all need to be fixed in this milestone; this is the punch list.

- **Bundle targets** (`src-tauri/tauri.conf.json`): only `appimage`, `deb`, `rpm`. No `dmg`/`app`
  (or macOS entitlements / signing) yet. Roadmap packaging should add those.
- **README / setup**: build instructions list Debian WebKitGTK apt packages. macOS needs Xcode
  Command Line Tools and uses WKWebView, not webkit2gtk.
- **Data directory.** Settings, session and chats use `dirs::config_dir()/Portal Terminal`
  (Linux `~/.config/Portal Terminal/`, macOS `~/Library/Application Support/Portal Terminal/`).
  `$PORTAL_DATA_DIR` overrides either. That folder is created only when those files are
  written (`settings_set`, later session/chat persist). WebKitGTK localStorage (the `view`,
  zoom, sidebar keys, etc.) lives under `~/.local/share/org.portalterminal.PortalTerminal/`
  (verified on Linux, 2026-12-05). The macOS WebKit equivalent is expected at
  `~/Library/WebKit/org.portalterminal.PortalTerminal/` (plus the usual Application Support /
  Caches dirs for the bundle id); that path has not been verified on a Mac.
- **Last-resort shell** is `/bin/bash` (exists on macOS as Bash 3.2). Fine as a fallback because
  `$SHELL` is normally `/bin/zsh` on macOS. The zsh integration (temp `ZDOTDIR`) is already
  implemented; it has been unit-tested, not yet run on a real Mac.
- **`hardware_gl()`** (`src-tauri/src/commands.rs`): probes `/dev/dri/renderD*` on Linux; on any
  other OS it returns `true` (unless `LIBGL_ALWAYS_SOFTWARE` is set, which is a Mesa/Linux env).
  Software GL on a macOS VM will not be detected the same way.
- **ARCHITECTURE §6 / WebKitGTK notes**: Linux webview only. macOS will use WKWebView (different
  clipboard, CSP, and GL-renderer behaviour; `WEBKIT_DISABLE_DMABUF_RENDERER` / `GDK_BACKEND` do
  not apply).
- **Bench harness** (`bench/`, `bench/qa/bench.py`, `launch-shot.sh`): Xvfb + xdotool + `/proc`
  PSS. Needs a macOS equivalent (no xdotool, different memory accounting) before Timmy can run
  the same numbers on a Mac.
- **Shortcuts in the README** are written as Ctrl+… The UI already treats Meta the same as Ctrl
  (`ctrlKey || metaKey`) and xterm is created with `macOptionIsMeta: true`. Docs should mention ⌘.
- **P-055 / Windows**: `#[cfg(windows)]` in `pty.rs` already refuses to spawn. Leave it.
