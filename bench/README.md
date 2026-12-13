# bench/

| File | What |
|---|---|
| `run-baseline.sh [runs]` | Everything below in one go (refuses to run while Timmy's Electron bench runs). |
| `qa/bench.py`, `qa/size.sh` | Timmy's QA bench, copied **unchanged** from `/workspace/portal-qa/bench/` so results land here, not in his tree. Generic adapter: window title "Portal Terminal", Ctrl+Shift+T opens a tab, bash sources `~/.bashrc` (all true for dev1). Use `PORTAL_START_VIEW=chat` to start like v0.3.9. |
| `startup_prompt.py BIN [runs] [display]` | Launch -> first PROMPT_COMMAND marker with a tab opened at launch (`PORTAL_START_VIEW=term`). |
| `bridge_throughput.py` | Runs the ORIGINAL v0.3.9 `pty_bridge.py` read-only with the same workload/sentinel as `crates/portal-core/examples/pty_throughput.rs`. |
| `launch-shot.sh [bin] [outdir]` | Xvfb (:134) + xdotool screenshots of the app window into `/workspace/portal-terminal-shots/`. |
| `qa/timmy-tools/` | Copies of Timmy's X11 tools (`drv.py`, `latency_flood.py`, `pss_sharing.py`, `keylog.py`) used for typing p50/p95 and flood-to-sentinel. |
| `results/` | `baseline-2026-12-05.md` (dev1, with the PSS correction), `dev1.2-*.md`, raw JSON/JSONL/logs. |

Env knobs the app reads (QA only): `PORTAL_START_VIEW=chat|split|term`, `PORTAL_RENDERER=webgl|canvas|dom`,
`PORTAL_DATA_DIR=<dir>`. Under Xvfb set `WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11` and do **not** set
`LIBGL_ALWAYS_SOFTWARE=1` (WebKitGTK paints nothing).
