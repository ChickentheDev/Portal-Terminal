// Terminal panel: tab bar with glass droplet · Split · Blocks · Ask AI · Hide,
// blocks rail, search bar, and 1–2 side-by-side panes per tab (v0.3.9 layout, Brad).
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GlassPanel, useGlass, useSpring } from '../glass';
import type { Settings } from '../api';
import type { RendererKind } from '../terminal/xterm';
import { Chip, CopyButton } from './controls';
import { GlassTerminal, type BlockInfo, type PaneHandle, type PaneShortcut } from './GlassTerminal';
import { GlassHiddenCtx, useGlassHidden, useUi } from './uiContext';
import { corner } from './corners';

const SPLIT_MIN = 20, SPLIT_MAX = 80; // % of the width the left pane may take

export interface PaneInfo { title: string; blocks: (BlockInfo & { at: number })[]; running: string | null; cwd?: string | null; shell?: string | null }
export interface TabState { key: number; panes: number[]; focused: number; closing?: number }

interface Props {
  tabs: TabState[];
  active: number | null;
  panes: Record<number, PaneInfo>;
  visible: boolean;
  view: 'chat' | 'split' | 'term';
  settings: Settings;
  forceRenderer: RendererKind | null;
  handles: React.MutableRefObject<Map<number, PaneHandle>>;
  setActive: (k: number) => void;
  onNewTab: () => void;
  onCloseTab: (k: number) => void;
  onSplit: (tabKey: number) => void;
  onClosePane: (tabKey: number, paneKey: number) => void;
  onPaneClosed: (tabKey: number, paneKey: number) => void;
  onFocusPane: (tabKey: number, paneKey: number) => void;
  onAskAi: (text: string) => void;
  onHide: () => void;
  onRenderer: (r: RendererKind) => void;
  onShortcut: (paneKey: number, a: PaneShortcut) => void;
  onPaneEvent: {
    ready: (k: number, h: PaneHandle) => void;
    title: (k: number, t: string) => void;
    exit: (k: number, code: number | null) => void;
    block: (k: number, b: BlockInfo) => void;
    running: (k: number, c: string | null) => void;
  };
  searchOpen: boolean;
  /** Palette / Settings is open: panes mirror their canvas into the overlay glass. */
  overlayOpen: boolean;
  setSearchOpen: (o: boolean) => void;
}

function TabBar({ tabs, active, panes, setActive, onNew, onClose }: {
  tabs: TabState[]; active: number | null; panes: Record<number, PaneInfo>; setActive: (k: number) => void; onNew: () => void; onClose: (k: number) => void;
}) {
  const ui = useUi();
  const hidden = useGlassHidden();
  const rowRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<number, HTMLElement>());
  const [geo, setGeo] = useState({ x: 0, w: 0, y: 0, h: 0 });
  const measure = useCallback(() => {
    const el = active != null ? tabRefs.current.get(active) : null;
    if (el) setGeo({ x: el.offsetLeft, w: el.offsetWidth, y: el.offsetTop, h: el.offsetHeight });
  }, [active]);
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    tabRefs.current.forEach((el) => ro.observe(el));
    if (rowRef.current) ro.observe(rowRef.current);
    const iv = setInterval(measure, 120); // new tabs animate their width in
    const stop = setTimeout(() => clearInterval(iv), 700);
    return () => { ro.disconnect(); clearInterval(iv); clearTimeout(stop); };
  }, [measure, tabs.length]);
  const [cx, vx] = useSpring(geo.x + geo.w / 2, { stiffness: 210, damping: 20 });
  const stretch = Math.min(Math.abs(vx) * 0.06, 60);
  const dw = 26 + stretch;
  return (
    <div className="pt-tabrow" ref={rowRef} role="tablist" aria-label="Terminals">
      {tabs.map((t, i) => {
        const on = t.key === active;
        const title = panes[t.focused]?.title || `Terminal ${i + 1}`;
        return (
          <GlassPanel key={t.key} as="div" ref={(el: HTMLElement | null) => { if (el) tabRefs.current.set(t.key, el); else tabRefs.current.delete(t.key); }}
            className={`pt-tab ${on ? 'on' : ''}`} hidden={hidden} group="tabs" merge={12} radius={corner('lg')} interactive order={1}
            tint={on ? ui.activeTint : ui.chipTint} strength={0.9} bezel={10} shadow={0.22}            onClick={() => setActive(t.key)} role="tab" aria-selected={on} title={title}>
            <span className={`pt-tab-dot ${panes[t.focused]?.running ? 'run' : ''}`} />
            <span className="pt-tab-title">{title}</span>{t.panes.length > 1 && <span className="pt-tab-badge" title="Split into 2 panes">2</span>}
            <button className="pt-tab-x" aria-label={`Close ${title}`} title="Close (Ctrl+Shift+W)" onClick={(e) => { e.stopPropagation(); onClose(t.key); }}>×</button>
          </GlassPanel>
        );
      })}
      <GlassPanel as="button" className="pt-tab-new" hidden={hidden} group="tabs" merge={12} radius={corner('lg')} interactive order={1} tint={ui.chipTint} strength={0.9} bezel={10} shadow={0.22}
        onClick={onNew} aria-label="New terminal" title="New terminal (Ctrl+Shift+T)">+</GlassPanel>
      {geo.w > 0 && (
        <GlassPanel className="pt-tab-drop" hidden={hidden} group="tabs" merge={12} order={1} radius={corner('xs')} tint={ui.dropTint} strength={0.8} bezel={4} shadow={0}
          style={{ left: cx - dw / 2, width: dw, top: geo.y + geo.h + 4 }} aria-hidden="true" />
      )}
    </div>
  );
}

function fmtMs(ms: number) { return ms < 1000 ? `${(ms / 1000).toFixed(2)}s` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`; }

function Blocks({ info, onRerun, onAsk }: { info?: PaneInfo; onRerun: (c: string) => void; onAsk: (b: BlockInfo) => void }) {
  const ui = useUi();
  const hidden = useGlassHidden();
  const list = info ? [...info.blocks].reverse() : [];
  return (
    <GlassPanel className="pt-blocks" hidden={hidden} radius={corner('lg')} tint={ui.chipTint} strength={0.8} bezel={10} order={1} shadow={0.2} aria-label="Command blocks">
      {info?.running && (
        <div className="pt-block running"><span className="pt-block-cmd">❯ {info.running}</span><span className="pt-block-st">running…</span></div>
      )}
      {list.map((b) => (
        <div key={b.at} className={`pt-block ${b.code ? 'bad' : ''}`}>
          <span className="pt-block-cmd">❯ {b.command || '(command)'}</span>
          <span className={`pt-block-st ${b.code ? 'bad' : 'ok'}`}>exit {b.code ?? '?'} · {fmtMs(b.ms)}</span>
          <CopyButton text={b.command} title="Copy this command" />
          <button className="pt-link" onClick={() => onRerun(b.command)}>Rerun</button>
          {!!b.code && <button className="pt-link" onClick={() => onAsk(b)}>Explain</button>}
        </div>
      ))}
      {!list.length && !info?.running && <div className="pt-empty-note">No commands yet. Blocks need shell integration (OSC 133).</div>}
    </GlassPanel>
  );
}

export interface SearchOpts { caseSensitive: boolean; regex: boolean }

function SearchBar({ handle, onClose, opts, setOpts }: { handle?: PaneHandle; onClose: () => void; opts: SearchOpts; setOpts: (o: SearchOpts) => void }) {
  const ui = useUi();
  const [q, setQ] = useState('');
  const [count, setCount] = useState<{ i: number; n: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setTimeout(() => input.current?.focus(), 0); }, []);
  useEffect(() => {
    const s = handle?.xterm?.search;
    if (!s) return;
    const d = s.onDidChangeResults((r) => setCount(r ? { i: r.resultIndex, n: r.resultCount } : null));
    return () => { d.dispose(); s.clearDecorations(); };
  }, [handle]);
  // A bad pattern in regex mode would make SearchAddon throw (it calls RegExp() itself), so validate first.
  const badRegex = (() => { if (!opts.regex || !q) return false; try { new RegExp(q); return false; } catch { return true; } })();
  const deco = { matchBackground: '#404040', activeMatchBackground: ui.accent, matchOverviewRuler: '#888888', activeMatchColorOverviewRuler: ui.accent };
  const run = (dir: 1 | -1, text: string, o: SearchOpts, incremental = false) => {
    const s = handle?.xterm?.search;
    if (!s) return;
    let bad = false;
    if (o.regex) { try { new RegExp(text); } catch { bad = true; } }
    if (!text || bad) { s.clearDecorations(); setCount(null); return; }
    const so = { decorations: deco, caseSensitive: o.caseSensitive, regex: o.regex };
    if (dir > 0) s.findNext(text, { ...so, incremental }); else s.findPrevious(text, so);
  };
  const toggle = (k: keyof SearchOpts) => { const o = { ...opts, [k]: !opts[k] }; setOpts(o); run(1, q, o, true); input.current?.focus(); };
  const msg = !q ? '' : badRegex ? 'Invalid regex' : count && count.n ? `${count.i + 1}/${count.n}` : count ? 'No results' : '';
  return (
    <GlassPanel className="pt-searchbar" focusRing radius={corner('lg')} tint={ui.panelTint} strength={1} order={4} shadow={0.35} role="search">
      <input ref={input} value={q} placeholder="Find in terminal" spellCheck={false} aria-label="Find in terminal" aria-invalid={badRegex || undefined}
        onChange={(e) => { setQ(e.target.value); run(1, e.target.value, opts, true); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); run(e.shiftKey ? -1 : 1, q, opts); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); handle?.xterm?.term.focus(); }
          else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC') { e.preventDefault(); toggle('caseSensitive'); }
          else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR') { e.preventDefault(); toggle('regex'); }
        }} />
      <button type="button" className={`pt-toggle ${opts.caseSensitive ? 'on' : ''}`} aria-pressed={opts.caseSensitive} aria-label="Match case" title="Match case (Alt+C)" onClick={() => toggle('caseSensitive')}>Aa</button>
      <button type="button" className={`pt-toggle ${opts.regex ? 'on' : ''}`} aria-pressed={opts.regex} aria-label="Use regular expression" title="Regular expression (Alt+R)" onClick={() => toggle('regex')}>.*</button>
      <span className={`pt-search-count ${badRegex ? 'bad' : ''}`} aria-live="polite">{msg}</span>
      <button className="pt-icon" onClick={() => run(-1, q, opts)} title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button>
      <button className="pt-icon" onClick={() => run(1, q, opts)} title="Next match (Enter)" aria-label="Next match">↓</button>
      <button className="pt-icon" onClick={() => { onClose(); handle?.xterm?.term.focus(); }} title="Close (Esc)" aria-label="Close search">×</button>
    </GlassPanel>
  );
}

function TabBody({ tab, active, p }: { tab: TabState; active: boolean; p: Props }) {
  const ui = useUi();
  const { mode, reducedMotion } = useGlass();
  const glass = mode === 'webgl2';
  const split = tab.panes.length > 1 && tab.closing == null;
  const [splitS] = useSpring(split ? 1 : 0, { stiffness: 170, damping: 19 });
  const [merging, setMerging] = useState(false);
  const [mergeS] = useSpring(merging ? 46 : 0, { stiffness: 120, damping: 16 });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (reducedMotion) return;
    setMerging(true);
    const t = setTimeout(() => setMerging(false), 420);
    return () => clearTimeout(t);
  }, [split, reducedMotion]);
  // Unsplit: keep the closing pane until the pinch-apart animation finishes.
  useEffect(() => {
    if (tab.closing != null && splitS < 0.01) p.onPaneClosed(tab.key, tab.closing);
  }, [tab.closing, splitS, tab.key, p]);
  const vis = active && p.visible;
  // Split ratio: percentage of the width for the left pane (20-80 %). Dragging follows the pointer exactly; the xterm hosts refit through
  // GlassTerminal's ResizeObserver (settled once per gesture, one SIGWINCH). Double-click / Enter resets 50/50 with a short transition.
  const [pct, setPct] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [resetting, setResetting] = useState(false);
  const panesRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (tab.panes.length < 2) setPct(50); }, [tab.panes.length]);
  const clamp = (v: number) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, v));
  const gap = 10 * Math.min(1, Math.max(0, splitS));
  const reset = () => {
    if (!reducedMotion) { setResetting(true); window.setTimeout(() => setResetting(false), 260); }
    setPct(50);
  };
  const dragTo = (clientX: number) => {
    const r = panesRef.current?.getBoundingClientRect();
    if (!r || r.width <= gap) return;
    setPct(clamp(((clientX - r.left - gap / 2) / (r.width - gap)) * 100));
  };
  const divider = tab.panes.length > 1 && (
    <div className={`pt-divider ${dragging ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" aria-label="Resize split panes" tabIndex={0}
      aria-valuemin={SPLIT_MIN} aria-valuemax={SPLIT_MAX} aria-valuenow={Math.round(pct)} aria-valuetext={`${Math.round(pct)}% / ${Math.round(100 - pct)}%`}
      title="Drag to resize · double-click to reset"
      style={{ width: gap, opacity: Math.min(1, splitS * 2), pointerEvents: split ? 'auto' : 'none' }}
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); setResetting(false); dragTo(e.clientX); }}
      onPointerMove={(e) => { if (dragging) dragTo(e.clientX); }}
      onPointerUp={(e) => { setDragging(false); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 2;
        if (e.key === 'ArrowLeft') { e.preventDefault(); setPct((v) => clamp(v - step)); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setPct((v) => clamp(v + step)); }
        else if (e.key === 'Home') { e.preventDefault(); setPct(SPLIT_MIN); }
        else if (e.key === 'End') { e.preventDefault(); setPct(SPLIT_MAX); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reset(); }
      }} />
  );
  return (
    <div className={`pt-panes ${dragging ? 'is-dragging' : ''} ${resetting ? 'is-resetting' : ''}`} ref={panesRef} style={{ display: active ? 'flex' : 'none' }}>
      {tab.panes.map((k, i) => {
        const second = i === 1;
        const grow = second ? Math.max(0, splitS) * (100 - pct) : pct;
        const focused = tab.focused === k;
        return (
          <Fragment key={k}>
          {second && divider}
          <GlassPanel className={`pt-pane ${focused && tab.panes.length > 1 ? 'focused' : ''}`} group={`panes-${tab.key}`} merge={mergeS} radius={corner('xl')}
            tint={ui.paneTint} strength={1} frost={1.4} order={0} hidden={!vis} style={{ flexGrow: grow, opacity: second ? Math.min(1, splitS * 2) : 1 }}
            onMouseDown={() => p.onFocusPane(tab.key, k)}>
            {tab.panes.length > 1 && (
              <div className="pt-pane-head">
                <span className="pt-pane-title">{p.panes[k]?.title || (second ? 'Right' : 'Left')}</span>
                <span className="pt-spacer" />
                <button className="pt-icon pt-pane-x" title="Close this pane" aria-label="Close this pane" onClick={(e) => { e.stopPropagation(); p.onClosePane(tab.key, k); }}>×</button>
              </div>
            )}
            <GlassTerminal paneKey={k} visible={vis} focused={vis && focused} settings={p.settings} transparent={glass} mirror={glass && p.overlayOpen}
              cwd={p.panes[k]?.cwd} shell={p.panes[k]?.shell} forceRenderer={p.forceRenderer}
              onReady={p.onPaneEvent.ready} onTitle={p.onPaneEvent.title} onExit={p.onPaneEvent.exit} onBlock={p.onPaneEvent.block}
              onRunning={p.onPaneEvent.running} onRenderer={p.onRenderer} onShortcut={p.onShortcut} onFocus={(pk) => p.onFocusPane(tab.key, pk)} />
          </GlassPanel>
          </Fragment>
        );
      })}
    </div>
  );
}

export function TerminalPanel(p: Props) {
  const [showBlocks, setShowBlocks] = useState(false);
  const [searchOpts, setSearchOpts] = useState<SearchOpts>({ caseSensitive: false, regex: false }); // kept while the bar is closed
  const tab = p.tabs.find((t) => t.key === p.active) ?? null;
  const info = tab ? p.panes[tab.focused] : undefined;
  const handle = tab ? p.handles.current.get(tab.focused) : undefined;
  const nBlocks = info?.blocks.length ?? 0;

  const askAi = () => {
    const x = handle?.xterm;
    if (!x) return;
    let text = x.term.getSelection();
    if (!text) {
      const b = x.term.buffer.active, lines: string[] = [];
      for (let i = Math.max(0, b.length - 40); i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '');
      text = lines.join('\n').trim();
    }
    p.onAskAi(text);
  };

  return (
    <GlassHiddenCtx.Provider value={!p.visible}>
    <section className="pt-termpanel" aria-label="Terminal" style={{ visibility: p.visible ? 'visible' : 'hidden' }}>
      <div className="pt-term-head">
        <TabBar tabs={p.tabs} active={p.active} panes={p.panes} setActive={p.setActive} onNew={p.onNewTab} onClose={p.onCloseTab} />
        <button className="pt-icon" title="Search terminal (Ctrl+F)" aria-label="Search terminal" onClick={() => p.setSearchOpen(!p.searchOpen)}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></svg>
        </button>
        <button className="pt-link pt-split-btn" disabled={!tab} title="Split this terminal into two side-by-side panes (Ctrl+Shift+D)"
          onClick={() => tab && p.onSplit(tab.key)}>{tab && tab.panes.length > 1 && tab.closing == null ? 'Unsplit' : 'Split'}</button>
        <span className="pt-spacer" />
        <Chip active={showBlocks} onClick={() => setShowBlocks((s) => !s)} title="Show the command blocks for this terminal">Blocks{nBlocks ? ` (${nBlocks})` : ''}</Chip>
        <Chip onClick={askAi} title="Send the selected text (or the last lines) to the AI">Ask AI about this</Chip>
        {p.view === 'split' && <button className="pt-link" onClick={p.onHide} title="Hide terminal (Ctrl+`)">Hide</button>}
      </div>
      {showBlocks && (
        <Blocks info={info}
          onRerun={(c) => { handle?.session?.write(c + '\r'); handle?.xterm?.term.focus(); }}
          onAsk={(b) => p.onAskAi(`Why did \`${b.command}\` fail with exit ${b.code}?`)} />
      )}
      <div className="pt-term-body">
        {p.tabs.map((t) => <TabBody key={t.key} tab={t} active={t.key === p.active} p={p} />)}
        {!p.tabs.length && <div className="pt-empty"><button className="pt-link" onClick={p.onNewTab}>Open a terminal</button></div>}
        {p.searchOpen && handle && <SearchBar key={tab?.focused} handle={handle} onClose={() => p.setSearchOpen(false)} opts={searchOpts} setOpts={setSearchOpts} />}
      </div>
    </section>
    </GlassHiddenCtx.Provider>
  );
}
