#!/usr/bin/env python3
"""Shows that PSS of a WebKitGTK app depends on other WebKit processes on the box (shared libs split).
Launches dev1 (chat view, fake HOME) on :144, measures tree RSS/PSS/USS, then starts a 2nd instance on :145 and re-measures the first."""
import os, sys, time, subprocess, signal, tempfile
sys.path.insert(0, '/workspace/portal-qa/bench'); import bench
BIN = sys.argv[1] if len(sys.argv) > 1 else '/tmp/pt-target/release/portal-terminal'
def uss_tree(pid):
    rss = pss = uss = 0
    for p in bench.tree_pids(pid):
        try:
            for l in open(f'/proc/{p}/smaps_rollup'):
                f = l.split()
                if f[0] == 'Rss:': rss += int(f[1])
                elif f[0] == 'Pss:': pss += int(f[1])
                elif f[0] in ('Private_Clean:', 'Private_Dirty:'): uss += int(f[1])
        except Exception: pass
    return dict(rss_mb=round(rss/1024,1), pss_mb=round(pss/1024,1), uss_mb=round(uss/1024,1))
apps, disps = [], []
try:
    for n in (144, 145):
        root = tempfile.mkdtemp(prefix='pt-pss-'); home, _ = bench.make_home(root)
        d = bench.Display(n); disps.append(d)
        env = dict(d.env, HOME=home, PORTAL_START_VIEW='chat', WEBKIT_DISABLE_DMABUF_RENDERER='1', GDK_BACKEND='x11')
        a = subprocess.Popen([BIN], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid); apps.append(a)
        bench.wait_window(d, 'Portal Terminal', 30); time.sleep(6)
        print(f'instances={len(apps)} first-instance tree:', uss_tree(apps[0].pid), flush=True)
finally:
    for a in apps:
        try: os.killpg(a.pid, signal.SIGTERM)
        except Exception: pass
    time.sleep(0.5)
    for a in apps:
        try: os.killpg(a.pid, signal.SIGKILL)
        except Exception: pass
    for d in disps: d.close()
