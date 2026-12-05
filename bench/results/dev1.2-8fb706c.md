# Perf, 2026-12-05 (America/New_York): v0.4.0-dev1.2 vs v0.3.9

Clean worktree build of **336b6a6** (`npx tauri build --bundles deb,rpm,appimage`,
`CARGO_TARGET_DIR=/tmp/pt-target-dev12`). **8fb706c** (Brad's §11 glass docs) and this
results commit are documentation only and do not change the application binary.
Embedded assets: shipping `assets/index-CIRUfee_.js`; comparable-bench binary
(`?ui=dev1` App, worktree-only patch of `main.tsx`) `assets/index-Dl1_0aac.js`.

**Method** (Timmy's): Xvfb 1280×800, no `/dev/dri`, software GL. Env
`PORTAL_START_VIEW=chat WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11`. Never
`LIBGL_ALWAYS_SOFTWARE=1`. Median of 5, v0.3.9 (`/workspace/portal-qa/run039`) measured
in the same session. dev1.2 started with **0 other WebKit processes**. Load at start
2.30 / 4.38 / 4.37; it rose to ~5–8 while the suite ran (shared box). Scripts:
`/workspace/portal-qa/bench/bench.py`, `bench/startup_prompt.py`, copies of Timmy's
`latency_flood.py` / `pss_sharing.py` in `bench/qa/timmy-tools/`.

**Start-view note.** The shipping UI is PortalShell. On a fresh profile,
`PORTAL_START_VIEW` still wins; otherwise the default view is Split. PortalShell
always spawns a first terminal tab even in Chat view (hidden), so "idle chat" PSS
is not comparable to v0.3.9 or to Greg's App. The comparable column below is the
`?ui=dev1` App, which opens no PTY until Ctrl+Shift+T (same as Timmy's 74bcf87 runs).
PortalShell numbers are a footnote.

## Official same-session table (median of 5)

| Metric | v0.3.9 | dev1.2 App (`?ui=dev1`, DOM) | |
|---|---|---|---|
| Cold start → window mapped | 0.322 s [0.306–0.401] | **0.134 s** [0.114–0.170] | better |
| Cold start → first prompt | 0.652 s (electron UI-ready + tab) | **0.765 s** [0.735–0.809] (`startup_prompt.py`, `PORTAL_START_VIEW=term`) | see notes |
| Ctrl+Shift+T → prompt | 0.105 s [0.098–0.126] | **0.091 s** [0.083–0.112] | better (the 74bcf87 canvas regression is gone) |
| Idle chat view, PSS / RSS | 279.2 / 603.7 MB | **184.2 / 335.8 MB** | **−34% PSS** |
| 1 terminal PSS | 296.0 MB | **193.2 MB** | |
| 4 terminals PSS / RSS | 318.8 / 684.8 MB | **201.5 / 374.0 MB** | **−37% PSS** |
| After 2M-line flood PSS | 388.4 MB | **286.2 MB** | |
| `yes \| head 200000`, shell side | 0.105 s | **0.062 s** | |
| `seq 2M`, shell side | 1.225 s | **1.132 s** | |
| Typing median | 1.95 ms | 2.16 ms | slightly slower |
| Typing p95 | 4.27 ms (range 4.08–16.0; two noisy runs) | **3.10 ms** (range 2.83–12.03; one outlier) | better this session, still noisy under load |
| Flood to sentinel, `yes` 200k | 0.214 s | **0.196 s** | better (74bcf87 canvas was 0.377 s) |
| Flood to sentinel, `seq` 2M | 1.441 s | **1.332 s** | better (74bcf87 canvas was 1.985 s) |
| Packages | .deb 72.4 MiB; AppImage 104 MiB | **.deb 2.92 MiB; .rpm 2.93 MiB; AppImage 89.96 MiB** (binary 6.57 MiB) | |

The 74bcf87 canvas auto-renderer regressions Timmy filed (new tab, typing p95, `yes` /
`seq` flood-to-sentinel) are gone with the DOM default on software GL. Remaining
honest deltas vs v0.3.9 in this session: typing median is 0.21 ms higher (2.16 vs
1.95); first-prompt is not a clean comparison because the electron adapter uses
CDP UI-ready + tab (0.652 s) while `startup_prompt.py` waits for a real
`PROMPT_COMMAND` marker with a tab opened at launch (0.765 s). Timmy's earlier
v0.3.9 first-prompt figure was 0.933 s.

## Shipping PortalShell (same session, `PORTAL_START_VIEW=chat`)

Not comparable for idle memory or new-tab time: a PTY is spawned at launch even in
Chat view, so `t_tab_prompt_s` is negative (the first prompt already exists).

| Metric | PortalShell |
|---|---|
| Window mapped | 0.120 s [0.116–0.193] |
| First prompt (`startup_prompt.py`, `PORTAL_START_VIEW=term`) | 0.888 s [0.847–1.006] |
| Idle PSS / RSS | 223.2 / 385.8 MB (includes the hidden first PTY) |
| 1 / 4 terminals PSS | 232.5 / 253.8 MB |
| After flood PSS | 315.2 MB |
| `yes` / `seq` shell side | 0.045 / 1.554 s |

Clipboard under Xvfb: all of Timmy's `clipboard.py` / `clipboard2.py` cases passed
on the `?ui=dev1` App. The same tests against PortalShell returned empty pastes
(likely focus: Split/composer). A real-desktop confirmation of PortalShell paste is
still needed.

## PSS sharing (why 128.7 / 162 were wrong)

`pss_sharing.py` on the `?ui=dev1` binary, idle chat, this session:

- 1 instance: PSS 184.1 / RSS 336.0 / USS 131.1 MB
- 2 instances, first tree: PSS **132.9** / RSS 333.7 / USS 67.0 MB

RSS is stable; PSS drops by ~50 MB when another WebKitGTK process is alive and
shares libraries. The original dev1 claim of 128.7 idle / 162.4 at 4 tabs was that
effect, not a standalone measurement.

## Raw JSON / logs

- `generic-dev12-8fb706c-dev1ui-20261205-064629.json`
- `generic-dev12-8fb706c-shell-20261205-064807.json`
- `electron-v039-8fb706c-session-20261205-064938.json`
- `latency_flood_dev12-8fb706c-ui.json`, `latency_flood_v039-8fb706c-session.json`
- `pss_sharing-8fb706c.log`, `official-8fb706c.log`

Earlier same-day reruns of 7da6099 (before glass 0.1.3/0.1.4) and of 74bcf87 live
under `/workspace/portal-qa/dev1.2-7da6099/bench/` and
`/workspace/portal-qa/bench/results/`.
