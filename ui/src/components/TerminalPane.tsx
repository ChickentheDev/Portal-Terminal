import { useEffect, useRef } from 'react';
import { createTerminal, readClipboardText, writeClipboardText, type OscEvent, type Settings, type TermSession } from '../api';
import { createXterm, type RendererKind, type XtermBundle } from '../terminal/xterm';

export interface BlockInfo { command: string; code: number | null; ms: number }

export interface PaneHandle {
  session: TermSession | null;
  xterm: XtermBundle | null;
}

interface Props {
  tabKey: number;
  active: boolean;
  settings: Settings;
  cwd?: string;
  forceRenderer: RendererKind | null;
  onReady: (key: number, h: PaneHandle) => void;
  onTitle: (key: number, title: string) => void;
  onExit: (key: number, code: number | null) => void;
  onBlock: (key: number, b: BlockInfo) => void;
  onRenderer: (r: RendererKind) => void;
  onShortcut: (key: number, action: 'newTab' | 'closeTab' | 'toggleView') => void;
}

/** One xterm.js instance bound to one Rust PTY session. */
export function TerminalPane(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<PaneHandle>({ session: null, xterm: null });
  const props = useRef(p);
  props.current = p;

  useEffect(() => {
    const el = host.current!;
    const x = createXterm(el, {
      fontSize: p.settings.termFont,
      fontFamily: p.settings.termFontFamily,
      theme: p.settings.theme,
      forceRenderer: p.forceRenderer,
      onRendererChange: (r) => props.current.onRenderer(r),
    });
    handle.current.xterm = x;
    const { term, fit } = x;
    try { fit.fit(); } catch { /* not laid out yet */ }

    let disposed = false;
    let session: TermSession | null = null;
    // Command block timing from OSC 133 (full Warp-style rail lands in dev2).
    let cmd = '';
    let started = 0;
    const onOsc = (ev: OscEvent) => {
      if (ev.kind === 'E') cmd = ev.command;
      else if (ev.kind === 'C') started = performance.now();
      else if (ev.kind === 'D' && started) {
        props.current.onBlock(p.tabKey, { command: cmd, code: ev.code, ms: Math.round(performance.now() - started) });
        started = 0;
      }
    };

    // Clipboard through the Tauri plugin (api/clipboard.ts): WebKitGTK's
    // navigator.clipboard fails outside a user activation, which broke
    // right-click paste and the first Ctrl+Shift+C (QA M3).
    const copy = () => { const t = term.getSelection(); if (t) void writeClipboardText(t).catch(() => {}); };
    const paste = () => { void readClipboardText().then((t) => { if (t) term.paste(t); }).catch(() => {}); };
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === '`') { props.current.onShortcut(p.tabKey, 'toggleView'); return false; }
      if (mod && e.shiftKey && k === 't') { props.current.onShortcut(p.tabKey, 'newTab'); return false; }
      if (mod && e.shiftKey && k === 'w') { props.current.onShortcut(p.tabKey, 'closeTab'); return false; }
      if (mod && e.shiftKey && k === 'c') { e.preventDefault(); copy(); return false; }
      if (mod && !e.shiftKey && k === 'c' && term.hasSelection()) { e.preventDefault(); copy(); term.clearSelection(); return false; }
      // preventDefault: otherwise WebKit's native paste also fires into xterm's
      // textarea and the text is pasted twice.
      if (mod && e.shiftKey && k === 'v') { e.preventDefault(); paste(); return false; }
      return true;
    });
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (term.hasSelection()) { copy(); term.clearSelection(); } else paste();
    };
    // Removed in cleanup: StrictMode mounts twice on the same element, which
    // would otherwise paste twice on right-click.
    el.addEventListener('contextmenu', onContextMenu);
    term.onTitleChange((t) => props.current.onTitle(p.tabKey, (t || '').slice(0, 30)));

    // StrictMode-safe: dev double-mount runs mount -> cleanup -> mount
    // synchronously. Deferring the spawn by a macrotask means the first mount's
    // cleanup cancels it before any PTY exists (no double spawn); a late reply
    // after unmount is killed below (no leak).
    let pendingAck = 0;
    const spawnTimer = window.setTimeout(() => createTerminal(
      { cols: term.cols, rows: term.rows, cwd: p.cwd ?? (p.settings.startDir || null) },
      {
        onData: (bytes) => {
          // Ack after xterm has parsed the frame -> backend flow control.
          // Bytes that arrive before createTerminal resolves must be counted
          // and flushed once the session exists (early-ack gap).
          term.write(bytes, () => {
            if (session) session.ack(bytes.length);
            else pendingAck += bytes.length;
          });
        },
        onEvent: (ev) => {
          if (ev.type === 'osc') onOsc(ev.event);
          else {
            if (ev.code) term.write(`\r\n[process exited with code ${ev.code}]\r\n`);
            props.current.onExit(p.tabKey, ev.code);
          }
        },
      },
    ).then((s) => {
      if (disposed) { void s.kill(); return; }
      session = s;
      if (pendingAck) { s.ack(pendingAck); pendingAck = 0; }
      handle.current.session = s;
      term.onData((d) => s.write(d));
      term.onBinary((d) => s.writeBinary(d));
      term.onResize(({ cols, rows }) => s.resize(cols, rows));
      s.resize(term.cols, term.rows);
      props.current.onReady(p.tabKey, handle.current);
      if (props.current.active) term.focus();
    }).catch((err) => {
      if (!disposed) term.write(`\r\n${String(err)}\r\n`);
    }), 0);

    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { try { fit.fit(); } catch { /* hidden */ } });
    });
    ro.observe(el);

    return () => {
      disposed = true;
      window.clearTimeout(spawnTimer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('contextmenu', onContextMenu);
      if (session) void session.kill();
      handle.current = { session: null, xterm: null };
      // xterm 5.5 Viewport queues setTimeout(0) syncScrollArea in open();
      // disposing in the same turn (StrictMode) throws on .dimensions.
      const bundle = x;
      const termToDispose = term;
      setTimeout(() => {
        try { if (bundle.dispose) bundle.dispose(); else termToDispose.dispose(); }
        catch { /* already gone */ }
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const x = handle.current.xterm;
    if (!x) return;
    x.setVisible?.(p.active); // only visible panes hold a WebGL context
    if (!p.active) return;
    requestAnimationFrame(() => { try { x.fit.fit(); } catch { /* */ } x.term.focus(); });
  }, [p.active]);

  return <div className="term-pane" ref={host} hidden={!p.active} data-tab={p.tabKey} />;
}
