"""Tiny X11 driver for QA of Portal Terminal builds (no CDP on WebKitGTK).
XTest via ctypes for low-overhead keys, Pillow for screenshots, /proc for process trees."""
import ctypes, os, sys, time, subprocess, signal, tempfile, glob
sys.path.insert(0, '/workspace/portal-qa/bench'); import bench
from PIL import ImageGrab

X = ctypes.cdll.LoadLibrary('libX11.so.6'); XT = ctypes.cdll.LoadLibrary('libXtst.so.6')
X.XOpenDisplay.restype = ctypes.c_void_p; X.XOpenDisplay.argtypes = [ctypes.c_char_p]
X.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]; X.XKeysymToKeycode.restype = ctypes.c_ubyte
X.XStringToKeysym.argtypes = [ctypes.c_char_p]; X.XStringToKeysym.restype = ctypes.c_ulong
X.XFlush.argtypes = [ctypes.c_void_p]; X.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
XT.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

class App:
    def __init__(self, cmd, disp_num, env_extra=None, home=None, start_wait=True, name='Portal Terminal', cwd=None):
        self.root = tempfile.mkdtemp(prefix='ptqa-')
        if home: self.home, self.marks = home, os.path.join(self.root, 'marks')
        else: self.home, self.marks = bench.make_home(self.root)
        self.d = bench.Display(disp_num); self.num = disp_num
        env = dict(self.d.env, HOME=self.home, WEBKIT_DISABLE_DMABUF_RENDERER='1', GDK_BACKEND='x11')
        for k in ('XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'): env.pop(k, None)
        env.update(env_extra or {}); self.env = env
        self.t0 = time.time()
        self.log = open(os.path.join(self.root, 'app.log'), 'w')
        self.p = subprocess.Popen(cmd, env=env, cwd=cwd, stdout=self.log, stderr=subprocess.STDOUT, preexec_fn=os.setsid)
        self.dpy = X.XOpenDisplay(f':{disp_num}'.encode())
        self.win = None
        if start_wait:
            tw, self.win = bench.wait_window(self.d, name, 60)
            self.d.x('xdotool mousemove 640 400')
    def keysym(self, s): return X.XKeysymToKeycode(self.dpy, X.XStringToKeysym(s.encode()))
    def combo(self, spec, gap=0.0):
        """spec like 'ctrl+shift+t' (xdotool keysym names)."""
        parts = spec.split('+'); mods = {'ctrl': 'Control_L', 'shift': 'Shift_L', 'alt': 'Alt_L', 'super': 'Super_L'}
        codes = [self.keysym(mods.get(p, p)) for p in parts]
        for c in codes: XT.XTestFakeKeyEvent(self.dpy, c, 1, 0)
        for c in reversed(codes): XT.XTestFakeKeyEvent(self.dpy, c, 0, 0)
        X.XFlush(self.dpy)
        if gap: time.sleep(gap)
    def type(self, text, delay=0.012):
        names = {' ': 'space', '\n': 'Return', '|': 'bar', '>': 'greater', '<': 'less', ';': 'semicolon', '-': 'minus', '.': 'period', '/': 'slash',
                 '$': 'dollar', '"': 'quotedbl', "'": 'apostrophe', '=': 'equal', '_': 'underscore', ':': 'colon', ',': 'comma', '&': 'ampersand',
                 '(': 'parenleft', ')': 'parenright', '+': 'plus', '*': 'asterisk', '~': 'asciitilde', '#': 'numbersign', '%': 'percent', '!': 'exclam',
                 '\\': 'backslash', '[': 'bracketleft', ']': 'bracketright', '{': 'braceleft', '}': 'braceright', '@': 'at', '?': 'question', '`': 'grave', '^': 'asciicircum'}
        shifted = set('|><$"_:&()+*~#%!{}@?^') | set('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
        for ch in text:
            n = names.get(ch, ch)
            if ch in shifted: self.combo('shift+' + n)
            else: self.combo(n)
            time.sleep(delay)
    def run(self, line, wait=0.3): self.type(line + '\n'); time.sleep(wait)
    def shot(self, path):
        img = ImageGrab.grab(xdisplay=f':{self.num}'); img.save(path); return path
    def tree(self): return bench.tree_pids(self.p.pid)
    def procs(self):
        out = []
        for pid in self.tree():
            try:
                st = open(f'/proc/{pid}/stat').read(); comm = st[st.index('(')+1:st.rindex(')')]; state = st[st.rindex(')')+2]
                out.append((pid, comm, state))
            except Exception: pass
        return out
    def count(self, comm): return sum(1 for _, c, _ in self.procs() if c == comm)
    def zombies(self): return [x for x in self.procs() if x[2] == 'Z']
    def marks_n(self): return len(bench.read_marks(self.marks))
    def mem(self): return bench.mem(self.p.pid)
    def close(self, kill=True):
        if kill:
            try: os.killpg(self.p.pid, signal.SIGTERM)
            except Exception: pass
            time.sleep(0.5)
            try: os.killpg(self.p.pid, signal.SIGKILL)
            except Exception: pass
        self.d.close()
