#!/usr/bin/env python3
"""Portal Terminal QA bench. See README.md."""
import argparse, json, os, shutil, signal, statistics, subprocess, sys, time, tempfile, glob

HERE = os.path.dirname(os.path.abspath(__file__))
NS = 1_000_000_000

def now(): return time.time()

def sh(cmd, **kw): return subprocess.run(cmd, shell=True, capture_output=True, text=True, **kw)

def make_home(root):
    home = os.path.join(root, 'home'); os.makedirs(home, exist_ok=True)
    marks = os.path.join(root, 'marks'); os.makedirs(marks, exist_ok=True)
    with open(os.path.join(home, '.bashrc'), 'w') as f:
        f.write(f'''# bench fake HOME bashrc
export PS1='$ '
__pq_mark() {{ date +%s.%N >> "{marks}/prompts"; }}
PROMPT_COMMAND=__pq_mark
''')
    open(os.path.join(home, '.profile'), 'w').close()
    return home, marks

def tree_pids(root_pid):
    kids = {}
    for p in glob.glob('/proc/[0-9]*/stat'):
        try:
            s = open(p).read()
            pid = int(p.split('/')[2]); rest = s[s.rindex(')') + 2:].split()
            kids.setdefault(int(rest[1]), []).append(pid)
        except Exception: pass
    out, stack = [], [root_pid]
    while stack:
        p = stack.pop(); out.append(p); stack.extend(kids.get(p, []))
    return out

def mem(root_pid):
    rss = pss = 0; n = 0; names = {}
    for pid in tree_pids(root_pid):
        try:
            sm = open(f'/proc/{pid}/smaps_rollup').read()
            r = int([l for l in sm.splitlines() if l.startswith('Rss:')][0].split()[1])
            ps = int([l for l in sm.splitlines() if l.startswith('Pss:')][0].split()[1])
            rss += r; pss += ps; n += 1
            nm = open(f'/proc/{pid}/comm').read().strip(); names[nm] = names.get(nm, 0) + 1
        except Exception: pass
    return {'rss_mb': round(rss / 1024, 1), 'pss_mb': round(pss / 1024, 1), 'procs': n, 'by_name': names}

def du_mb(path):
    r = sh(f'du -sm "{path}" 2>/dev/null | cut -f1'); return int(r.stdout.strip() or 0)

class Display:
    def __init__(self, num):
        self.num = num; self.env = dict(os.environ, DISPLAY=f':{num}')
        self.p = subprocess.Popen(['Xvfb', f':{num}', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            if sh(f'DISPLAY=:{num} xdotool getdisplaygeometry').returncode == 0: break
            time.sleep(0.05)
    def x(self, cmd):
        return subprocess.run(cmd, shell=True, env=self.env, capture_output=True, text=True)
    def close(self):
        self.p.terminate(); self.p.wait()

def wait_window(disp, name, timeout=60):
    t0 = now()
    while now() - t0 < timeout:
        r = disp.x(f'xdotool search --onlyvisible --name "{name}" | head -1')
        if r.stdout.strip(): return now(), r.stdout.strip()
        time.sleep(0.01)
    return None, None

def read_marks(marks):
    p = os.path.join(marks, 'prompts')
    try: return [float(x) for x in open(p).read().split()]
    except FileNotFoundError: return []

def wait_marks(marks, n, timeout=30):
    t0 = now()
    while now() - t0 < timeout:
        m = read_marks(marks)
        if len(m) >= n: return m
        time.sleep(0.005)
    return read_marks(marks)

def keys(disp, win, combo): disp.x(f'xdotool key --window {win} --clearmodifiers {combo}')
def keys_focus(disp, combo): disp.x(f'xdotool key --clearmodifiers {combo}')
def type_text(disp, text): disp.x(f'xdotool type --delay 1 -- "{text}"'); disp.x('xdotool key Return')

def cdp_wait_ready(port, timeout=60):
    r = subprocess.run(['node', os.path.join(HERE, 'cdp_ready.js'), str(port), str(timeout)], capture_output=True, text=True)
    try: return float(r.stdout.strip())
    except ValueError: return None

def run_once(args, disp_num, run_idx, workroot):
    root = os.path.join(workroot, f'run{run_idx}'); shutil.rmtree(root, ignore_errors=True); os.makedirs(root)
    home, marks = make_home(root)
    disp = Display(disp_num)
    res = {}
    env = dict(disp.env, HOME=home)
    for k in ('XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'): env.pop(k, None)
    port = 9400 + run_idx
    if args.adapter == 'electron':
        cmd = [os.path.join(args.app_dir, 'node_modules/electron/dist/electron'), '.', '--no-sandbox', f'--remote-debugging-port={port}']
        cwd = args.app_dir; wname = 'Portal Terminal'
    else:
        cmd = args.cmd.split(); cwd = args.cwd or None; wname = args.window_name
    t_launch = now()
    app = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=open(os.path.join(root, 'app.log'), 'w'), stderr=subprocess.STDOUT, preexec_fn=os.setsid)
    try:
        tw, win = wait_window(disp, wname)
        if not tw: res['error'] = 'window never appeared'; return res
        res['t_window_s'] = round(tw - t_launch, 3)
        disp.x('xdotool mousemove 640 400')
        if args.adapter == 'electron':
            tr = cdp_wait_ready(port); res['t_ui_ready_s'] = round(tr - t_launch, 3) if tr else None
            t_ready = tr or now()
        else:
            time.sleep(args.ready_sleep); t_ready = now(); res['t_ui_ready_s'] = round(t_ready - t_launch, 3)
        time.sleep(args.settle)
        res['idle_mem'] = mem(app.pid)
        # open first terminal
        t_open = now(); keys_focus(disp, 'ctrl+shift+t')
        m = wait_marks(marks, 1)
        if m:
            res['t_first_prompt_s'] = round(m[0] - t_launch, 3)   # launch -> first prompt
            res['t_tab_prompt_s'] = round(m[0] - t_open, 3)        # keystroke -> first prompt
            res['t_ready_plus_tab_prompt_s'] = round(res['t_ui_ready_s'] + res['t_tab_prompt_s'], 3)  # launch -> prompt if user opens a tab the moment UI is ready
        else: res['t_first_prompt_s'] = None
        time.sleep(args.settle); res['mem_1_tab'] = mem(app.pid)
        # 4 terminals total
        for i in range(3):
            keys_focus(disp, 'ctrl+shift+t'); time.sleep(0.4)
        wait_marks(marks, 4, 20); time.sleep(args.settle)
        res['mem_4_tabs'] = mem(app.pid)
        res['prompts_seen'] = len(read_marks(marks))
        # throughput in focused (4th) tab. Commands write start/end stamps from the shell.
        for name, work in (('yes_200k', 'yes | head -n 200000'), ('seq_2m', 'seq 1 2000000')):
            t0f, t1f = os.path.join(root, name + '.t0'), os.path.join(root, name + '.t1')
            line = f'date +%s.%N > {t0f}; {work}; date +%s.%N > {t1f}'
            type_text(disp, line)
            t0 = now()
            while now() - t0 < args.thr_timeout and not os.path.exists(t1f): time.sleep(0.01)
            try:
                res[f'thr_{name}_shell_s'] = round(float(open(t1f).read()) - float(open(t0f).read()), 3)
            except Exception: res[f'thr_{name}_shell_s'] = None
            time.sleep(1.0)
        res['mem_after_flood'] = mem(app.pid)
        # app-wide responsiveness after flood: time for a trivial command's prompt
        n0 = len(read_marks(marks)); t = now(); type_text(disp, 'true')
        m = wait_marks(marks, n0 + 1, 60)
        res['post_flood_prompt_s'] = round(m[-1] - t, 3) if len(m) > n0 else None
        if args.adapter == 'electron':
            res['cdp_note'] = 'run latency_cdp.js separately for renderer-side numbers'
        return res
    finally:
        try: os.killpg(app.pid, signal.SIGTERM)
        except Exception: pass
        time.sleep(0.5)
        try: os.killpg(app.pid, signal.SIGKILL)
        except Exception: pass
        disp.close()

def summarize(runs):
    keys_ = set(k for r in runs for k, v in r.items() if isinstance(v, (int, float)))
    out = {}
    for k in sorted(keys_):
        vals = [r[k] for r in runs if isinstance(r.get(k), (int, float))]
        out[k] = {'median': round(statistics.median(vals), 3), 'min': min(vals), 'max': max(vals), 'n': len(vals)}
    for k in ('idle_mem', 'mem_1_tab', 'mem_4_tabs', 'mem_after_flood'):
        vals = [r[k] for r in runs if k in r]
        if vals:
            out[k] = {'rss_mb_median': statistics.median(v['rss_mb'] for v in vals), 'pss_mb_median': statistics.median(v['pss_mb'] for v in vals),
                      'procs_median': statistics.median(v['procs'] for v in vals), 'by_name_last': vals[-1]['by_name']}
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--adapter', choices=['electron', 'generic'], required=True)
    ap.add_argument('--app-dir'); ap.add_argument('--cmd'); ap.add_argument('--cwd'); ap.add_argument('--window-name', default='Portal Terminal')
    ap.add_argument('--ready-sleep', type=float, default=2.0); ap.add_argument('--settle', type=float, default=4.0)
    ap.add_argument('--thr-timeout', type=float, default=120); ap.add_argument('--runs', type=int, default=3)
    ap.add_argument('--display', type=int, default=97); ap.add_argument('--tag', default='')
    a = ap.parse_args()
    work = tempfile.mkdtemp(prefix='pqbench-')
    runs = []
    for i in range(a.runs):
        r = run_once(a, a.display, i, work); r['run'] = i; runs.append(r); print(json.dumps(r), flush=True)
    out = {'adapter': a.adapter, 'tag': a.tag, 'when': time.strftime('%Y-%m-%d %H:%M:%S %Z'), 'uptime': open('/proc/loadavg').read().strip(),
           'nproc': os.cpu_count(), 'runs': runs, 'summary': summarize(runs)}
    os.makedirs(os.path.join(HERE, 'results'), exist_ok=True)
    fn = os.path.join(HERE, 'results', f'{a.adapter}{("-" + a.tag) if a.tag else ""}-{time.strftime("%Y%m%d-%H%M%S")}.json')
    json.dump(out, open(fn, 'w'), indent=1); print('wrote', fn); print(json.dumps(out['summary'], indent=1))
    shutil.rmtree(work, ignore_errors=True)

if __name__ == '__main__': main()
