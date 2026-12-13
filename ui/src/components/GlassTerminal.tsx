// One xterm.js pane bound to one PTY session, drawn on Liquid Glass (Brad).
// Session wiring follows Greg's TerminalPane (api/terminal.ts): raw bytes in,
// term_ack after xterm has parsed each frame, term_resize on every fit that
// changes cols/rows, term_kill on unmount.
//
// xterm comes from Greg's terminal/xterm.ts (renderer policy, WebGL context budget,
// setVisible, mirrorTo, dispose). Glass extras here:
//  * transparent background (set right after creation; works on WebGL, canvas and DOM),
//    the theme background becomes the pane's glass tint instead;
//  * while an overlay (⌘K palette, Settings) is open, Greg's mirrorTo copies every
//    render synchronously inside term.onRender into a hidden 2D canvas, registered with
//    useGlassSource so the overlay glass refracts real terminal text. Closed overlay =
//    no copies. DOM renderer = nothing to copy (overlay shows base glass + backdrop).
import { useEffect, useRef } from 'react';
import { createTerminal, readClipboardText, writeClipboardText, type OscEvent, type Settings, type TermSession } from '../api';
import type { RendererKind, XtermBundle } from '../terminal/xterm';
import { useGlassSource } from '../glass';
import { MONO_STACKS, TERM_THEMES } from '../terminal/themes';
import { createXterm } from '../terminal/xterm';
import type { ITheme } from '@xterm/xterm';

export function glassTheme(name: string, transparent: boolean): ITheme {
  const t = TERM_THEMES[name] ?? TERM_THEMES.dark;
  return transparent ? { ...t, background: 'rgba(0,0,0,0)' } : t;
}

export interface BlockInfo { command: string; code: number | null; ms: number }

export interface PaneHandle {
  session: TermSession | null;
  xterm: XtermBundle | null;
}

export type PaneShortcut = 'newTab' | 'closeTab' | 'toggleView' | 'search' | 'split';

interface Props {
  paneKey: number;
  /** Pane is on screen (its tab is active and the terminal panel is open). */
  visible: boolean;
  /** Pane should own keyboard focus. */
  focused: boolean;
  settings: Settings;
  /** Transparent xterm background over glass (false in the no-WebGL2 fallback). */
  transparent: boolean;
  /** An overlay (palette / Settings) is open over WebGL2 glass: mirror the canvas into the glass scene. */
  mirror: boolean;
  cwd?: string | null;
  shell?: string | null;
  forceRenderer: RendererKind | null;
  onReady: (key: number, h: PaneHandle) => void;
  onTitle: (key: number, title: string) => void;
  onExit: (key: number, code: number | null) => void;
  onBlock: (key: number, b: BlockInfo) => void;
  onRunning: (key: number, command: string | null) => void;
  onRenderer: (r: RendererKind) => void;
  onShortcut: (key: number, action: PaneShortcut) => void;
  onFocus: (key: number) => void;
}

export function GlassTerminal(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLCanvasElement>(null);
  const handle = useRef<PaneHandle>({ session: null, xterm: null });
  const props = useRef(p);
  props.current = p;
  const markDirty = useGlassSource(mirrorRef);
  const mirrorCtl = useRef<(on: boolean) => void>(() => {}); // start/stop mirroring (set once xterm exists)

  useEffect(() => {
    const el = host.current!;
    const x = createXterm(el, {
      fontSize: p.settings.termFont,
      fontFamily: p.settings.termFontFamily,
      theme: p.settings.theme,
      forceRenderer: p.forceRenderer,
      onRendererChange: (r) => props.current.onRenderer(r),
    });
    if (p.transparent) {
      x.term.options.allowTransparency = true;
      x.term.options.theme = glassTheme(p.settings.theme, true);
    }
    handle.current.xterm = x;
    const { term, fit } = x;

    // Fit only when the pane really has room: a collapsed panel (Chat view, a pane
    // mid-split) must not resize the PTY down to 1 row.
    const safeFit = () => {
      if (el.clientWidth < 40 || el.clientHeight < 24) return;
      try { fit.fit(); } catch { /* not laid out yet */ }
    };
    safeFit();

    let disposed = false;
    // --- mirror for the glass scene -----------------------------------------
    const mirror = mirrorRef.current!;
    const placeMirror = () => { // keep the mirror's CSS box on top of .xterm-screen
      const screen = el.querySelector('.xterm-screen') as HTMLElement | null;
      if (disposed || !screen || !wrap.current) return;
      const sr = screen.getBoundingClientRect(), wr = wrap.current.getBoundingClientRect();
      const st = mirror.style;
      const l = `${sr.left - wr.left}px`, t = `${sr.top - wr.top}px`, cw = `${sr.width}px`, ch = `${sr.height}px`;
      if (st.left !== l) st.left = l; if (st.top !== t) st.top = t;
      if (st.width !== cw) st.width = cw; if (st.height !== ch) st.height = ch;
    };
    const freeMirror = () => { mirror.width = 0; mirror.height = 0; mirror.style.width = '0px'; mirror.style.height = '0px'; markDirty(); };
    let stopMirror: (() => void) | null = null;
    mirrorCtl.current = (on: boolean) => {
      stopMirror?.(); stopMirror = null;
      if (!on || disposed) { freeMirror(); return; }
      // mirrorTo refreshes the terminal itself, so the first copy lands next frame.
      stopMirror = x.mirrorTo ? x.mirrorTo(mirror, () => { placeMirror(); markDirty(); }) : null;
      if (!stopMirror) freeMirror(); // DOM renderer: nothing to copy
    };

    let session: TermSession | null = null;
    // Bytes parsed before term_create resolved (output can beat the invoke reply):
    // acked as soon as the session exists so backend flow control never stalls.
    let unacked = 0;
    let cmd = '';
    let started = 0;
    const onOsc = (ev: OscEvent) => {
      if (ev.kind === 'E') cmd = ev.command;
      else if (ev.kind === 'C') { started = performance.now(); props.current.onRunning(p.paneKey, cmd || null); }
      else if (ev.kind === 'D' && started) {
        props.current.onBlock(p.paneKey, { command: cmd, code: ev.code, ms: Math.round(performance.now() - started) });
        props.current.onRunning(p.paneKey, null);
        started = 0;
      }
    };

    const copy = () => { const t = term.getSelection(); if (t) void writeClipboardText(t).catch(() => {}); };
    const paste = async () => { try { const t = await readClipboardText(); if (t) term.paste(t); } catch { /* clipboard unavailable */ } };
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const fire = (a: PaneShortcut) => { e.preventDefault(); props.current.onShortcut(p.paneKey, a); return false; };
      if (mod && k === '`') return fire('toggleView');
      if (mod && e.shiftKey && k === 't') return fire('newTab');
      if (mod && e.shiftKey && k === 'w') return fire('closeTab');
      if (mod && e.shiftKey && k === 'd') return fire('split');
      if (mod && !e.shiftKey && k === 'f') return fire('search'); // v0.3.9: Ctrl+F never reaches the PTY
      if (mod && e.shiftKey && k === 'c') { e.preventDefault(); copy(); return false; }
      if (mod && !e.shiftKey && k === 'c' && term.hasSelection()) { e.preventDefault(); copy(); term.clearSelection(); return false; }
      if (mod && e.shiftKey && k === 'v') { e.preventDefault(); void paste(); return false; }
      return true;
    });
    const onCtx = (e: MouseEvent) => {
      e.preventDefault();
      if (term.hasSelection()) { copy(); term.clearSelection(); } else void paste();
    };
    el.addEventListener('contextmenu', onCtx);
    const onFocusIn = () => props.current.onFocus(p.paneKey);
    el.addEventListener('focusin', onFocusIn);
    term.onTitleChange((t) => props.current.onTitle(p.paneKey, (t || '').slice(0, 30)));

    // StrictMode-safe (same as Greg's TerminalPane): defer the spawn one macrotask so
    // the dev double-mount's cleanup cancels it before any PTY exists.
    const spawnTimer = window.setTimeout(() => createTerminal(
      { cols: term.cols, rows: term.rows, cwd: p.cwd ?? (p.settings.startDir || null), ...(p.shell ? { shell: p.shell } : null) },
      {
        onData: (bytes) => {
          if (disposed) return; // late frames for a pane React already unmounted (StrictMode, fast close)
          const n = bytes.length;
          term.write(bytes, () => { if (session) session.ack(n); else unacked += n; });
        },
        onEvent: (ev) => {
          if (disposed) return;
          if (ev.type === 'osc') onOsc(ev.event);
          else {
            if (ev.code) term.write(`\r\n[process exited with code ${ev.code}]\r\n`);
            props.current.onExit(p.paneKey, ev.code);
          }
        },
      },
    ).then((s) => {
      if (disposed) { void s.kill(); return; }
      session = s;
      handle.current.session = s;
      if (unacked) { s.ack(unacked); unacked = 0; }
      term.onData((d) => s.write(d));
      term.onBinary((d) => s.writeBinary(d));
      term.onResize(({ cols, rows }) => s.resize(cols, rows));
      s.resize(term.cols, term.rows);
      props.current.onReady(p.paneKey, handle.current);
      if (props.current.focused) term.focus();
    }).catch((err) => {
      if (!disposed) term.write(`\r\n${String(err)}\r\n`);
    }), 0);

    // Panels animate with springs, so sizes change every frame for ~300 ms. Refit
    // once the size has held for 80 ms: the shell gets one SIGWINCH per gesture,
    // not one per frame. term_resize only goes out when cols/rows change (onResize).
    let settle = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(settle);
      settle = window.setTimeout(safeFit, 80);
    });
    ro.observe(el);

    return () => {
      disposed = true;
      window.clearTimeout(spawnTimer);
      stopMirror?.();
      ro.disconnect();
      clearTimeout(settle);
      el.removeEventListener('contextmenu', onCtx);
      el.removeEventListener('focusin', onFocusIn);
      if (session) void session.kill();
      // dispose is deferred one task inside createXterm (xterm.ts), so StrictMode/fast close is safe here.
      if (x.dispose) x.dispose(); else term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme / font changes from Settings apply live.
  useEffect(() => {
    const x = handle.current.xterm;
    if (!x) return;
    x.term.options.fontSize = p.settings.termFont;
    x.term.options.fontFamily = MONO_STACKS[p.settings.termFontFamily] ?? MONO_STACKS.system;
    x.term.options.theme = glassTheme(p.settings.theme, p.transparent);
  }, [p.settings.termFont, p.settings.termFontFamily, p.settings.theme, p.transparent]);

  // Mirror only while an overlay is open and this pane is on screen.
  useEffect(() => { mirrorCtl.current(p.mirror && p.visible); }, [p.mirror, p.visible]);

  // Only visible panes hold a WebGL context (Greg's budget); hidden ones use canvas.
  useEffect(() => { handle.current.xterm?.setVisible?.(p.visible); }, [p.visible]);

  useEffect(() => {
    if (!p.visible) return;
    const x = handle.current.xterm;
    if (!x) return;
    requestAnimationFrame(() => {
      const el = host.current;
      if (el && el.clientWidth >= 40 && el.clientHeight >= 24) { try { x.fit.fit(); } catch { /* */ } }
      if (p.focused) x.term.focus();
    });
  }, [p.visible, p.focused]);

  return (
    <div className="pt-term" ref={wrap}>
      <div className="pt-term-host" ref={host} data-pane={p.paneKey} />
      <canvas className="pt-term-mirror" ref={mirrorRef} aria-hidden="true" />
    </div>
  );
}
