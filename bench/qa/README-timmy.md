# Portal Terminal QA bench

Re-runnable against v0.3.9 (Electron) and the Rust/Tauri rewrite. Everything is X11-level
(Xvfb + xdotool + /proc), so the same measurements apply to both. Electron-only extras use CDP.

Requirements: Xvfb, xdotool, python3, node >= 22 (for the CDP helpers), a fake-HOME (created automatically).

    # v0.3.9 (Electron). run039/ is a copy of the source with npm install done.
    python3 bench.py --adapter electron --app-dir /workspace/portal-qa/run039 --runs 5

    # Rewrite build (any binary that opens an X11 window titled like --window-name)
    python3 bench.py --adapter generic --cmd "/path/to/portal-terminal" --window-name "Portal Terminal" \
        --ready-sleep 2.0 --runs 5

What it measures (see BASELINE.md for definitions):
  t_window       launch -> top-level window mapped
  t_ui_ready     launch -> UI usable (electron: TermUI ready via CDP; generic: window + --ready-sleep)
  t_first_prompt launch -> first shell prompt of the first terminal tab (via PROMPT_COMMAND marker
                 written by the fake-HOME ~/.bashrc, so the app's shell MUST source ~/.bashrc)
  t_tab_prompt   "open terminal" keystroke -> first prompt
  idle RAM       RSS and PSS summed over the app's whole process tree (chat view, no terminal)
  RAM 1 tab / 4 tabs  same, after opening terminals
  throughput     shell-side wall time of `yes | head -n 200000` and `seq 1 2000000` typed into the terminal
                 (+ renderer-side time-to-sentinel for electron via CDP)
  sizes          install/bundle size (du) -- see size.sh

Results are written as JSON to results/<adapter>-<timestamp>.json and echoed.
Keep the machine otherwise idle; other agents share this box so numbers are noisy (record `uptime`).
