#!/usr/bin/env python3
"""Headless throughput of the v0.3.9 Python PTY bridge (pty_bridge.py), the
same workload/sentinel protocol as crates/portal-core/examples/pty_throughput.rs.
Runs the ORIGINAL script read-only from the v0.3.9 source tree.
usage: bridge_throughput.py '<workload>' [runs] [path/to/pty_bridge.py]"""
import json, os, subprocess, sys, time, select

work = sys.argv[1] if len(sys.argv) > 1 else 'yes | head -n 2000000'
runs = int(sys.argv[2]) if len(sys.argv) > 2 else 3
bridge = sys.argv[3] if len(sys.argv) > 3 else '/workspace/new-project-source/extracted/portal-terminal-0.3.9/pty_bridge.py'
SENT = b'__PT_DONE_7f3a__'
times = []; nbytes = 0
for _ in range(runs):
    r, w = os.pipe()
    os.set_inheritable(r, True)  # dup2(3,3) is a no-op and would keep O_CLOEXEC
    env = dict(os.environ, TERM='xterm-256color')
    p = subprocess.Popen(['python3', bridge, '/bin/sh', os.getcwd(), '120', '40'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, close_fds=False, preexec_fn=(lambda: os.dup2(r, 3)) if r != 3 else None, env=env)
    # fd 3 for the bridge = its control pipe; we never resize here, so give it a dummy read end.
    time.sleep(0.3)
    os.set_blocking(p.stdout.fileno(), False)
    try:
        while p.stdout.read(65536): pass
    except (BlockingIOError, TypeError): pass
    cmd = f"stty -echo; {work}; printf '%s%s\\n' __PT_DONE_ 7f3a__\n".encode()
    t0 = time.perf_counter(); p.stdin.write(cmd); p.stdin.flush()
    n = 0; tail = b''
    while True:
        select.select([p.stdout], [], [], 120)
        try: d = p.stdout.read(65536)
        except BlockingIOError: continue
        if not d: break
        n += len(d); tail = (tail + d)[-64:]
        if SENT in tail: break
    times.append(time.perf_counter() - t0); nbytes = n
    p.kill(); p.wait(); os.close(r); os.close(w)
times.sort(); med = times[len(times) // 2]
print(json.dumps({'impl': 'python-pty_bridge(v0.3.9)', 'workload': work, 'runs': runs, 'median_s': round(med, 3),
                  'min_s': round(times[0], 3), 'bytes': nbytes, 'mb_per_s': round(nbytes / med / 1e6, 1)}))
