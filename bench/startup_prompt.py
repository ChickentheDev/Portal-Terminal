#!/usr/bin/env python3
"""Cold start -> first shell prompt for the v0.4 app (PORTAL_START_VIEW=term opens
a tab at launch). Uses Timmy's fake-HOME PROMPT_COMMAND marker from
bench/qa/bench.py so it is comparable with BASELINE.md's "cold start -> first
prompt" (v0.3.9: 0.85 s = UI ready + Ctrl+Shift+T -> prompt, since v0.3.9
opens no terminal at launch).
usage: startup_prompt.py BINARY [runs] [display]"""
import json, os, signal, statistics, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'qa'))
import bench  # Timmy's helpers (copied read-only into bench/qa)

binary = sys.argv[1]; runs = int(sys.argv[2]) if len(sys.argv) > 2 else 5
disp_num = int(sys.argv[3]) if len(sys.argv) > 3 else 133
out = []
work = tempfile.mkdtemp(prefix='pt-startup-')
for i in range(runs):
    root = os.path.join(work, f'r{i}'); os.makedirs(root)
    home, marks = bench.make_home(root)
    d = bench.Display(disp_num)
    env = dict(d.env, HOME=home, PORTAL_START_VIEW='term', WEBKIT_DISABLE_DMABUF_RENDERER='1', GDK_BACKEND='x11')
    for k in ('XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'): env.pop(k, None)
    t0 = time.time()
    app = subprocess.Popen([binary], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid)
    try:
        tw, _ = bench.wait_window(d, 'Portal Terminal', 30)
        m = bench.wait_marks(marks, 1, 30)
        out.append({'t_window_s': round(tw - t0, 3) if tw else None, 't_first_prompt_s': round(m[0] - t0, 3) if m else None})
        print(json.dumps(out[-1]), flush=True)
    finally:
        try: os.killpg(app.pid, signal.SIGTERM)
        except Exception: pass
        time.sleep(0.5)
        try: os.killpg(app.pid, signal.SIGKILL)
        except Exception: pass
        d.close()
for k in ('t_window_s', 't_first_prompt_s'):
    v = [r[k] for r in out if r[k] is not None]
    if v: print(k, 'median', round(statistics.median(v), 3), 'min', min(v), 'max', max(v), 'n', len(v))
