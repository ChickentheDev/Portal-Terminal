"""X11-level typing latency (XTest key -> byte read by a raw-mode process on the PTY) and flood time-to-sentinel
(Enter -> magenta sentinel visible on the X server, screen polled). Same method for both apps. Software rendering (Xvfb, no GPU).
usage: latency_flood.py dev1|v039 display [runs]"""
import sys, time, os, json, random, statistics; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from drv import App
from PIL import ImageGrab
which, disp = sys.argv[1], int(sys.argv[2]); runs = int(sys.argv[3]) if len(sys.argv) > 3 else 2
HERE = os.path.dirname(os.path.abspath(__file__))
def launch():
    if which == 'dev1dom':
        a = App([os.environ.get('PT_BIN', '/tmp/pt-target/release/portal-terminal')], disp, env_extra={'PORTAL_START_VIEW': 'chat', 'PORTAL_RENDERER': 'dom'})
    elif which == 'dev1':
        a = App([os.environ.get('PT_BIN', '/tmp/pt-target/release/portal-terminal')], disp, env_extra={'PORTAL_START_VIEW': 'chat'})
    else:
        a = App(['/workspace/portal-qa/run039/node_modules/electron/dist/electron', '.', '--no-sandbox'], disp, cwd='/workspace/portal-qa/run039')
    time.sleep(3); a.combo('ctrl+shift+t'); time.sleep(2.0)
    return a
def has_magenta(img):
    px = img.convert('RGB').resize((img.width // 2, img.height // 2), 0).get_flattened_data()
    return sum(1 for (r, g, b) in px if r > 230 and g < 30 and b > 230) > 20
out = {'which': which, 'typing': [], 'flood': {}}
for run in range(runs):
    a = launch()
    try:
        # typing latency
        f = os.path.join(a.root, 'keys.txt'); N = 60
        a.run(f'python3 {HERE}/keylog.py {f} {N}', 0.2)
        t = time.time()
        while not os.path.exists(f + '.ready') and time.time() - t < 10: time.sleep(0.01)
        time.sleep(0.5); sent = []
        for i in range(N):
            sent.append(time.time()); a.combo('a'); time.sleep(0.08 + random.random() * 0.07)
        t = time.time()
        while not os.path.exists(f) and time.time() - t < 10: time.sleep(0.05)
        time.sleep(0.2); recv = [float(x) for x in open(f).read().split()]
        lat = [(r - s) * 1000 for s, r in zip(sent, recv)]
        lat_s = sorted(lat)
        out['typing'].append({'n': len(lat), 'median_ms': round(statistics.median(lat), 2), 'p95_ms': round(lat_s[int(0.95 * len(lat_s)) - 1], 2), 'max_ms': round(max(lat), 2)})
        time.sleep(0.5)
        # floods
        for name, work in (('yes_200k', 'yes | head -n 200000'), ('seq_2m', 'seq 1 2000000')):
            for rep in range(2):
                a.run('clear', 0.6)
                a.type(f"{work}; printf '\\e[48;2;255;0;255m%60s\\e[0m\\n' ''")
                time.sleep(0.3)
                t0 = time.time(); a.combo('Return'); seen = None
                while time.time() - t0 < 60:
                    if has_magenta(ImageGrab.grab(xdisplay=f':{disp}')): seen = time.time() - t0; break
                out['flood'].setdefault(name, []).append(round(seen, 3) if seen else None)
                time.sleep(1.0)
        if run == 0: a.shot(os.environ.get('PT_SHOTS', '/tmp') + f'/22-{which}-after-flood.png')
    finally:
        a.close()
for k, v in out['flood'].items():
    vv = [x for x in v if x]; out['flood'][k] = {'all': v, 'median_s': round(statistics.median(vv), 3) if vv else None}
print(json.dumps(out, indent=1))
