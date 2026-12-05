import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, getAppInfo, getSettings, inTauri, type AppInfo, type Settings } from './api';
import { TerminalPane, type BlockInfo, type PaneHandle } from './components/TerminalPane';
import type { RendererKind } from './terminal/xterm';

type View = 'chat' | 'split' | 'term';
interface Tab { key: number; title: string }

const params = new URLSearchParams(location.search);
const forced = params.get('renderer');
const FORCE_RENDERER: RendererKind | null = forced === 'dom' || forced === 'canvas' || forced === 'webgl' ? forced : null;

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  // v0.3.9 persisted the view in localStorage('view'); dev1 defaults to the terminal.
  const [view, setView] = useState<View>(() => (localStorage.getItem('view') as View) || 'term');
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [renderer, setRenderer] = useState<RendererKind | null>(null);
  const [lastBlock, setLastBlock] = useState<BlockInfo | null>(null);
  const seq = useRef(0);
  const panes = useRef(new Map<number, PaneHandle>());

  useEffect(() => {
    Promise.all([getSettings().catch(() => DEFAULT_SETTINGS), getAppInfo().catch(() => null)]).then(([s, i]) => {
      setSettings(s);
      setInfo(i);
      document.body.dataset.theme = s.theme;
    });
  }, []);

  useEffect(() => { localStorage.setItem('view', view); document.body.dataset.view = view; }, [view]);

  const newTab = useCallback(() => {
    const key = ++seq.current;
    setTabs((t) => [...t, { key, title: `Terminal ${key}` }]);
    setActive(key);
    setView((v) => (v === 'chat' ? 'split' : v));
  }, []);

  const closeTab = useCallback((key: number) => {
    panes.current.delete(key);
    setTabs((t) => {
      const i = t.findIndex((x) => x.key === key);
      const rest = t.filter((x) => x.key !== key);
      setActive((a) => (a === key ? (rest[Math.min(i, rest.length - 1)]?.key ?? null) : a));
      return rest;
    });
  }, []);

  // First tab once settings are known (dev1: one working tab is the bar).
  useEffect(() => { if (settings && seq.current === 0) newTab(); }, [settings, newTab]);

  // Shortcuts while focus is outside the terminal (v0.3.9: Ctrl+` and Ctrl+Shift+T).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('.term-pane')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === '`') { e.preventDefault(); setView((v) => (v === 'chat' ? 'split' : 'chat')); }
      else if (mod && e.shiftKey && k === 't') { e.preventDefault(); newTab(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [newTab]);

  // Test hook for Timmy's harness (not UI surface).
  useEffect(() => {
    (window as unknown as { __portal: unknown }).__portal = {
      tabs: () => tabs.map((t) => ({ ...t, sessionId: panes.current.get(t.key)?.session?.id ?? null })),
      active: () => active,
      renderer: () => renderer,
      lastBlock: () => lastBlock,
      write: (text: string) => { const s = active != null ? panes.current.get(active)?.session : null; s?.write(text); return !!s; },
      buffer: () => {
        const x = active != null ? panes.current.get(active)?.xterm : null;
        if (!x) return '';
        const b = x.term.buffer.active; const out: string[] = [];
        for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '');
        return out.join('\n').trimEnd();
      },
      newTab,
    };
  }, [tabs, active, renderer, lastBlock, newTab]);

  if (!settings) return <div className="boot">Portal Terminal</div>;
  const activeSession = active != null ? panes.current.get(active)?.session : null;

  return (
    <div className="app" data-view={view}>
      <header className="top" data-tauri-drag-region>
        <div className="brand">Portal Terminal <span className="ver">v{info?.version ?? '0.4.0-dev1'}</span></div>
        <nav className="seg" role="tablist" aria-label="View">
          {(['chat', 'split', 'term'] as View[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)} role="tab" aria-selected={view === v}>
              {v === 'chat' ? 'Chat' : v === 'split' ? 'Split' : 'Terminal'}
            </button>
          ))}
        </nav>
      </header>

      <main className="work">
        <section className="chatpane" aria-label="Chat">
          <div className="placeholder">
            <h2>Chat arrives in dev4</h2>
            <p>The Ollama agent, slash commands and chat history are being ported to Rust. The terminal below is live.</p>
          </div>
        </section>

        <section className="termpanel" aria-label="Terminal">
          <div className="term-head">
            <div className="term-tabs" role="tablist">
              {tabs.map((t) => (
                <div key={t.key} role="tab" aria-selected={t.key === active} className={'ttab' + (t.key === active ? ' active' : '')} onClick={() => setActive(t.key)}>
                  <span className="ttl">{t.title}</span>
                  <button className="x" aria-label="Close tab" onClick={(e) => { e.stopPropagation(); closeTab(t.key); }}>×</button>
                </div>
              ))}
              <button className="tbtn" onClick={newTab} title="New tab (Ctrl+Shift+T)" aria-label="New tab">+</button>
            </div>
            <div className="term-actions">
              <button className="tbtn" disabled title="Split panes land in dev2">Split</button>
              <button className="tbtn" disabled title="Search lands in dev2">Search</button>
              <button className="tbtn" disabled title="Blocks rail lands in dev2">Blocks</button>
            </div>
          </div>
          <div className="term-body">
            {tabs.map((t) => (
              <TerminalPane
                key={t.key}
                tabKey={t.key}
                active={t.key === active}
                settings={settings}
                forceRenderer={FORCE_RENDERER}
                onReady={(k, h) => panes.current.set(k, h)}
                onTitle={(k, title) => setTabs((ts) => ts.map((x) => (x.key === k ? { ...x, title: title || `Terminal ${k}` } : x)))}
                onExit={(k, code) => { if (!code) closeTab(k); }}
                onBlock={(_, b) => setLastBlock(b)}
                onRenderer={setRenderer}
                onShortcut={(k, a) => (a === 'newTab' ? newTab() : a === 'closeTab' ? closeTab(k) : setView((v) => (v === 'chat' ? 'split' : 'chat')))}
              />
            ))}
            {!tabs.length && <div className="empty"><button onClick={newTab}>Open a terminal</button></div>}
          </div>
        </section>
      </main>

      <footer className="status" aria-live="polite">
        <span>{inTauri() ? 'Rust PTY' : 'browser preview (mock PTY)'}</span>
        {activeSession && <span>session {activeSession.id} · {activeSession.shell}{activeSession.integrated ? ' · OSC 133' : ''}</span>}
        {renderer && <span>renderer: {renderer}</span>}
        {lastBlock && (
          <span className={lastBlock.code ? 'bad' : 'ok'}>
            last: <code>{lastBlock.command || '(command)'}</code> → {lastBlock.code ?? '?'} in {lastBlock.ms} ms
          </span>
        )}
      </footer>
    </div>
  );
}
