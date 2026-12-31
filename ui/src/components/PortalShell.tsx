// Portal Terminal shell on Liquid Glass (Brad): sidebar · header · chat · terminal
// panel · ⌘K palette, laid out like v0.3.9 (chat above, terminal below in Split).
// Wired: PTY sessions through Greg's api (term_create/write/resize/ack/kill),
// settings_get, app_info. Chats/agent/approvals/git run on the mock in chatApi.ts until dev2-dev4,
// file tree + git (dev3). Settings save through Greg's settings_set (mock: localStorage).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, autoGet, autoSet, chatSend, chatStop, chatsCreate, chatsDelete, chatsGet, chatsList, chatsRename, filesList, getAppInfo, getSession, gitStatus, setSession, toolDecide, diffKeep, diffRevert, writeClipboardText, type AutoMode, type ChatAttachment, type ChatEvent, type ChatMessage, type ChatSummary, type GitStatus, getSettings, inTauri, setSettings as saveSettings, setZoom, type AppInfo, type Settings } from '../api';
import { isSoftwareGl, setHardwareGlHint, type RendererKind } from '../terminal/xterm';
import { Splash } from './Logo';
import { SquircleDom } from './SquircleDom';
import { GlassPanel, GlassProvider, useGlass, useSpring } from '../glass';
import { applyStoredHotfix, hotfixCheck } from '../api/hotfix';
import { checkForUpdate, mockUpdateBanner, openReleaseUrl, parseReleaseNotes, relaunchApp, shouldAutoInstall, type AvailableUpdate, type UpdateBannerPhase } from '../api/updater';
import { ollamaStart, ollamaStatus, type OllamaStatus } from '../api/ollama';
import { modelGroups, providerKeysStatus, type KeyStatus } from '../api/providers';
import { OllamaSetup, mockSetupView } from './OllamaSetup';
import { ChatPanel } from './ChatPanel';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import type { BlockInfo, PaneHandle, PaneShortcut } from './GlassTerminal';
import { Header, type View } from './Header';
import { Sidebar } from './Sidebar';
import { TerminalPanel, type PaneInfo, type TabState } from './TerminalPanel';
import { accentRgba, glassTheme, themeVars, tint } from './themes';
import { SettingsModal, glassPrefs } from './SettingsModal';
import { corner } from './corners';
import { MONO_STACKS } from '../terminal/themes';
import { UiCtx, type UiTokens } from './uiContext';
import type { ChatMsg } from './preview';
import { applyChatEvent } from './chatStream';

import './portal-ui.css';

export interface PortalShellProps {
  /** Pre-loaded settings/info (App.tsx already has them); loaded here when omitted. */
  settings?: Settings;
  info?: AppInfo | null;
  /** Browser harness only: working directory label, chat to open at start, sidebar tab. */
  cwd?: string;
  initialChat?: string;
  initialSide?: 'chats' | 'files';
  forceRenderer?: RendererKind | null;
  /** Overrides for Settings > Appearance (harness URL flags). */
  reducedMotion?: 'auto' | boolean;
  glass?: 'auto' | 'on' | 'off';
  initialView?: View;
  initialPalette?: boolean;
  /** Override settings.layout (v0.3.9 'stacked' is the default; 'side' puts chat on the right). */
  initialLayout?: Layout;
  initialSettingsOpen?: boolean;
  /** Small "preview" badge (browser mock backend). */
  badge?: string | null;
}

const LS = { view: 'view', termH: 'termHeight', side: 'sidebarHidden', zoom: 'zoomLevel' };
export type Layout = 'stacked' | 'side';

/**
 * settings.glass -> GlassProvider's glass prop (portal-glass 0.1.1: 'auto' = WebGL2 with the
 * frame-time perf fallback, 'on', 'off'). ARCHITECTURE §5 also wants 'auto' flat on software GL
 * (llvmpipe/SwiftShader, app_info.hardwareGl=false) and with reduced motion; the provider does
 * not know about those, so they resolve to 'off' here before it starts.
 */
function effectiveGlass(mode: 'auto' | 'on' | 'off', reduceMotion: boolean): 'auto' | 'on' | 'off' {
  if (mode !== 'auto') return mode;
  const sysReduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return isSoftwareGl() || reduceMotion || sysReduce ? 'off' : 'auto';
}

export function PortalShell(props: PortalShellProps) {
  const [settings, setSettings] = useState<Settings | null>(props.settings ?? null);
  const [info, setInfo] = useState<AppInfo | null>(props.info ?? null);
  const [loaded, setLoaded] = useState(!!props.settings);
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    Promise.all([
      props.settings ? Promise.resolve(props.settings) : getSettings().catch(() => DEFAULT_SETTINGS),
      props.info !== undefined ? Promise.resolve(props.info) : getAppInfo().catch(() => null),
    ]).then(([s, i]) => {
      if (i) setHardwareGlHint(i.hardwareGl); // before any xterm/glass decides on WebGL
      setSettings(s); setInfo(i); setLoaded(true);
    });
  }, [props.settings, props.info]);
  useEffect(() => { if (settings) document.body.dataset.theme = settings.theme; }, [settings]);
  useEffect(() => { if (loaded) { const t = setTimeout(() => setSplash(false), 380); return () => clearTimeout(t); } }, [loaded]);
  const cur = useRef<Settings | null>(settings); cur.current = settings;
  const save = useCallback((next: Settings) => {
    // settings_set takes a patch: send only the keys that changed, apply live, then keep the
    // backend's normalized result (layout, glass, theme... all persist through Greg's api).
    const prev = (cur.current ?? {}) as Record<string, unknown>;
    const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(prev[k]) !== JSON.stringify(v))) as Partial<Settings>;
    setSettings(next);
    if (Object.keys(patch).length) saveSettings(patch).then(setSettings).catch(() => {});
  }, []);
  const ready = !!settings && loaded;
  const g = settings ? glassTheme(settings) : null;
  const gp = settings ? glassPrefs(settings) : null;
  // backdrop="aurora" (Sam, 2026-12-19): solid pure-black gave the glass nothing to
  // refract — panels read as flat black. Aurora is the shader's black brand surface
  // with a subtle accent glow + dot grid/hairlines; still unless Animated backdrop
  // is on in Settings, so an idle terminal still idles the GPU.
  return (
    <>
      {ready && settings && g && gp && (
        <GlassProvider className="pt-glass-root" backdrop="aurora" accent={g.accent} onAccent={g.onAccent} base={g.base} glass={effectiveGlass(props.glass ?? gp.glass, props.reducedMotion === true || gp.reduceMotion)}
          reducedMotion={props.reducedMotion ?? (gp.reduceMotion ? true : 'auto')}
          staticBackdrop={!gp.animatedBackdrop} style={themeVars(g) as React.CSSProperties}>
          <Shell {...props} settings={settings} info={info} setSettings={save} />
        </GlassProvider>
      )}
      {/* same tree slot before and after load, so the fade-out transition runs */}
      {splash && <Splash leaving={ready} />}
    </>
  );
}

function Shell(props: PortalShellProps & { settings: Settings; info: AppInfo | null; setSettings: (s: Settings) => void }) {
  const { settings, info } = props;
  const { mode } = useGlass();
  const g = glassTheme(settings);
  const tokens = useMemo<UiTokens>(() => ({
    // Dark tints lightened (Sam, 2026-12-19) so the aurora backdrop shows through the
    // glass and the rim refraction has something to bend; was panel 0.5 / pane 0.66 black.
    panelTint: g.light ? 'rgba(255,255,255,0.40)' : tint(g, settings.theme === 'dark' ? 0.30 : 0.26),
    paneTint: g.light ? 'rgba(255,255,255,0.62)' : tint(g, settings.theme === 'dark' ? 0.45 : 0.42),
    chipTint: g.light ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.08)',
    modalTint: g.light ? 'rgba(250,250,252,0.92)' : tint(g, 0.9),
    overlayTint: g.light ? 'rgba(250,250,252,0.86)' : tint(g, 0.82),
    activeTint: accentRgba(g, 0.2), dropTint: accentRgba(g, 0.55), solidTint: accentRgba(g, 1), accent: g.accent,
  }), [settings.theme, settings.accent]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- layout state ----------------------------------------------------------
  // v0.3.9 persisted the view in localStorage('view'); with nothing stored, PORTAL_START_VIEW
  // (app_info.startView) wins, else Split (chat above terminal).
  const [view, setViewRaw] = useState<View>(() => {
    const v = props.initialView ?? localStorage.getItem(LS.view) ?? info?.startView;
    return v === 'chat' || v === 'split' || v === 'term' ? v : 'split';
  });
  const setView = useCallback((v: View) => setViewRaw(v), []);
  useEffect(() => { localStorage.setItem(LS.view, view); document.body.dataset.view = view; }, [view]);
  const [sidebar, setSidebar] = useState(() => localStorage.getItem(LS.side) !== '1' && window.innerWidth > 820);
  useEffect(() => { localStorage.setItem(LS.side, sidebar ? '0' : '1'); }, [sidebar]);
  const [side, setSide] = useState<'chats' | 'files'>(props.initialSide ?? 'chats');
  const [termH, setTermH] = useState(() => parseInt(localStorage.getItem(LS.termH) || '', 10) || 340);
  const [paletteOpen, setPaletteOpen] = useState(!!props.initialPalette);
  const [settingsOpen, setSettingsOpen] = useState(!!props.initialSettingsOpen);
  const openSettings = useCallback(() => { setPaletteOpen(false); setSettingsOpen(true); }, []);
  const overlayOpen = paletteOpen || settingsOpen; // setup overlay renders above both
  const layout: Layout = props.initialLayout ?? (settings.layout === 'side' ? 'side' : 'stacked'); // Greg's settings.layout
  const setLayout = (f: (l: Layout) => Layout) => props.setSettings({ ...settings, layout: f(layout) });
  const [searchOpen, setSearchOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const flash = useCallback((t: string) => { setToast(t); window.setTimeout(() => setToast((x) => (x === t ? null : x)), 2200); }, []);
  // Auto-update (Sam, 2026-12-19): check shortly after launch; if a newer
  // release exists a prominent glass banner pops up on the MAIN screen (not
  // Settings — manual Check for updates stays there). Signed updates
  // auto-download + install in the background with a progress bar, then
  // "Restart to update" (quit + relaunch applies it too). GitHub-fallback
  // updates show the banner with a Download button until the signed feed
  // (latest.json) is live. Later dismisses that version only.
  const updMock = mockUpdateBanner(new URLSearchParams(location.search).get('update') ?? '');
  const [update, setUpdate] = useState<AvailableUpdate | null>(updMock?.update ?? null);
  const [updPhase, setUpdPhase] = useState<UpdateBannerPhase>(updMock?.phase ?? 'manual');
  const [updPct, setUpdPct] = useState<number | null>(updMock?.pct ?? null);
  const [updError, setUpdError] = useState<string | null>(updMock?.phase === 'error' ? 'Download interrupted — check your connection.' : null);
  const updStarted = useRef(false);
  const startAutoInstall = useCallback((u: AvailableUpdate) => {
    setUpdPhase('downloading'); setUpdPct(null); setUpdError(null);
    u.downloadAndInstall((pct) => setUpdPct(pct))
      .then(() => { setUpdPct(100); setUpdPhase('ready'); })
      .catch((e) => { setUpdPhase('error'); setUpdError(e instanceof Error ? e.message : String(e)); });
  }, []);
  useEffect(() => {
    if (updMock) return;
    const t = window.setTimeout(() => { void checkForUpdate().then((r) => {
      if (r.status !== 'available') return;
      if (localStorage.getItem('pt.updateDismissed') === r.update.version) return;
      setUpdate(r.update);
      if (shouldAutoInstall(r.update) && !updStarted.current) {
        updStarted.current = true;
        startAutoInstall(r.update);
      } else setUpdPhase('manual');
    }); }, 2500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Hotfix channel (Sam, 2026-12-19): apply the stored UI hotfix at boot,
  // then check GitHub for a newer one. Downloaded hotfixes apply on
  // restart/reload — no new version needed. UI-only: Rust fixes still
  // ship in releases (Settings > Updates says so).
  const [hotfixReady, setHotfixReady] = useState<{ id: number; notes: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void applyStoredHotfix().then((id) => {
      if (!live || !id) return;
      if (localStorage.getItem('pt.hotfixToasted') !== String(id)) {
        localStorage.setItem('pt.hotfixToasted', String(id));
        flash(`Hotfix applied (#${id})`);
      }
    }).catch(() => {});
    const t = window.setTimeout(() => {
      void hotfixCheck().then((r) => {
        if (live && r.status === 'downloaded') setHotfixReady({ id: r.id, notes: r.notes });
      }).catch(() => {});
    }, 3500);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // First-run local-AI setup (Sam, 2026-12-19): if Ollama or the Hermes model
  // is missing on this machine, show the setup overlay (install needs the
  // user's click there). Installed-but-stopped auto-starts quietly when
  // Settings > Start Ollama automatically is on. Skip is remembered;
  // Settings > Agent & model can re-run setup any time.
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [setupRun, setSetupRun] = useState<{ reinstall: boolean; repull: boolean } | null>(null);
  const setupMock = mockSetupView(new URLSearchParams(location.search).get('setup') ?? '');
  useEffect(() => {
    if (setupMock) return;
    let live = true;
    void ollamaStatus().then(async (st) => {
      if (!live) return;
      setOllama(st);
      if (!st.localHost) return;
      if (st.needsSetup) {
        if (localStorage.getItem('pt.ollamaSetupSkipped') !== '1') setSetupRun({ reinstall: false, repull: false });
      } else if (!st.running && settings.autoOllama) {
        const next = await ollamaStart().catch(() => st);
        if (live) setOllama(next);
      }
    }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const closeSetup = (skipped: boolean) => {
    if (skipped) localStorage.setItem('pt.ollamaSetupSkipped', '1');
    setSetupRun(null);
    void ollamaStatus().then(setOllama).catch(() => {});
  };
  const setupDone = () => {
    localStorage.removeItem('pt.ollamaSetupSkipped');
    setSetupRun(null);
    void ollamaStatus().then(setOllama).catch(() => {});
    flash('Local AI ready — Hermes 3 8B is installed');
  };
  const dismissUpdate = () => {
    if (update) localStorage.setItem('pt.updateDismissed', update.version);
    setUpdate(null);
  };

  // ---- terminals -------------------------------------------------------------
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;
  const [panes, setPanes] = useState<Record<number, PaneInfo>>({});
  const [renderer, setRenderer] = useState<RendererKind | null>(null);
  const [lastBlock, setLastBlock] = useState<BlockInfo | null>(null);
  const seq = useRef(0);
  const handles = useRef(new Map<number, PaneHandle>());
  const panesRef = useRef(panes); panesRef.current = panes;
  const activeRef = useRef(active); activeRef.current = active;
  const newPane = (opts?: { cwd?: string | null; shell?: string | null }) => {
    const k = ++seq.current;
    setPanes((p) => ({ ...p, [k]: { title: '', blocks: [], running: null, cwd: opts?.cwd ?? null, shell: opts?.shell ?? null } }));
    return k;
  };
  const dropPanes = (keys: number[]) => {
    keys.forEach((k) => handles.current.delete(k));
    setPanes((p) => { const n = { ...p }; keys.forEach((k) => delete n[k]); return n; });
  };

  const newTab = useCallback((reveal: boolean = true, opts?: { cwd?: string | null; shell?: string | null }) => {
    const pk = newPane(opts);
    const key = ++seq.current;
    setTabs((t) => [...t, { key, panes: [pk], focused: pk }]);
    setActive(key);
    if (reveal) setViewRaw((v) => (v === 'chat' ? 'split' : v));
  }, []);
  const closeTab = useCallback((key: number) => {
    const t = tabsRef.current;
    const i = t.findIndex((x) => x.key === key);
    if (i < 0) return;
    dropPanes(t[i].panes);
    const rest = t.filter((x) => x.key !== key);
    setTabs(rest);
    setActive((a) => (a === key ? (rest[Math.min(i, rest.length - 1)]?.key ?? null) : a));
  }, []);
  const split = useCallback((tabKey: number) => {
    const cur = tabsRef.current.find((t) => t.key === tabKey);
    if (!cur) return;
    if (cur.panes.length > 1) {
      if (cur.closing != null) return;
      setTabs((ts) => ts.map((t) => (t.key === tabKey ? { ...t, closing: t.panes[1], focused: t.panes[0] } : t)));
      return;
    }
    const srcPane = cur.focused;
    const h = handles.current.get(srcPane);
    const fallbackCwd = panesRef.current[srcPane]?.cwd ?? null;
    const shell = h?.session?.shell || panesRef.current[srcPane]?.shell || null;
    const openRight = (dir: string | null) => {
      setTabs((ts) => ts.map((t) => {
        if (t.key !== tabKey || t.panes.length !== 1) return t;
        const pk = newPane({ cwd: dir, shell });
        return { ...t, panes: [t.panes[0], pk], focused: pk };
      }));
    };
    if (h?.session) void h.session.cwd().then((d) => openRight(d ?? fallbackCwd)).catch(() => openRight(fallbackCwd));
    else openRight(fallbackCwd);
  }, []);
  const paneClosed = useCallback((tabKey: number, paneKey: number) => {
    setTabs((ts) => ts.map((t) => (t.key === tabKey && t.panes.includes(paneKey)
      ? { key: t.key, panes: t.panes.filter((x) => x !== paneKey), focused: t.focused === paneKey ? t.panes.find((x) => x !== paneKey)! : t.focused }
      : t)));
    dropPanes([paneKey]);
  }, []);
  const closePane = useCallback((tabKey: number, paneKey: number) => {
    const t = tabsRef.current.find((x) => x.key === tabKey);
    if (!t || t.panes.length < 2 || !t.panes.includes(paneKey)) return;
    if (t.panes[1] === paneKey) {
      setTabs((ts) => ts.map((x) => (x.key === tabKey ? { ...x, closing: paneKey, focused: x.panes[0] } : x)));
    } else {
      dropPanes([paneKey]);
      setTabs((ts) => ts.map((x) => (x.key === tabKey ? { key: x.key, panes: [x.panes[1]], focused: x.panes[1] } : x)));
    }
  }, []);
  const focusPane = useCallback((tabKey: number, paneKey: number) => {
    setTabs((ts) => ts.map((t) => (t.key === tabKey && t.focused !== paneKey ? { ...t, focused: paneKey } : t)));
  }, []);
  const tabOfPane = (pk: number) => tabsRef.current.find((t) => t.panes.includes(pk));

  const [sessionDirty, setSessionDirty] = useState(0);
  const paneEvent = useMemo(() => ({
    ready: (k: number, h: PaneHandle) => {
      handles.current.set(k, h);
      setSessionDirty((n) => n + 1);
    },
    title: (k: number, title: string) => setPanes((p) => (p[k] ? { ...p, [k]: { ...p[k], title } } : p)),
    exit: (k: number, code: number | null) => {
      if (code) return; // non-zero: keep the pane so the message stays readable (v0.3.9)
      const t = tabOfPane(k);
      if (!t) return;
      if (t.panes.length > 1) closePane(t.key, k); else closeTab(t.key);
    },
    block: (k: number, b: BlockInfo) => {
      setLastBlock(b);
      setPanes((p) => (p[k] ? { ...p, [k]: { ...p[k], blocks: [...p[k].blocks.slice(-199), { ...b, at: performance.now() }] } } : p));
      setSessionDirty((n) => n + 1);
    },
    running: (k: number, c: string | null) => setPanes((p) => (p[k] ? { ...p, [k]: { ...p[k], running: c } } : p)),
  }), [closePane, closeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tab restore (dev2): load saved tabs from session.json on boot; fall back to one fresh tab.
  // Safe under React StrictMode (D2-01): only mark restored when an uncancelled run applies.
  // If the user opened a tab before getSession resolved (D2-05), prepend restored tabs instead of dropping them.
  const sessionRestored = useRef(false);
  useEffect(() => {
    if (sessionRestored.current) return;
    let cancelled = false;
    void getSession().then((saved) => {
      if (cancelled || sessionRestored.current) return;
      sessionRestored.current = true;
      const hadTabs = seq.current > 0;
      const restored = (saved?.tabs ?? []).filter((st) => Boolean(st && typeof st.cwd === 'string' && st.cwd.length > 0));
      if (restored.length > 0) {
        const nextTabs: TabState[] = [];
        const nextPanes: Record<number, PaneInfo> = {};
        for (const st of restored) {
          const pk = ++seq.current;
          const tk = ++seq.current;
          nextPanes[pk] = { title: '', blocks: [], running: null, cwd: st.cwd || null, shell: st.shell || null };
          nextTabs.push({ key: tk, panes: [pk], focused: pk });
        }
        setPanes((p) => ({ ...p, ...nextPanes }));
        if (hadTabs) {
          setTabs((ts) => [...nextTabs, ...ts]);
        } else {
          setTabs(nextTabs);
          const idx = Math.min(Math.max(0, (saved?.activeTab ?? 0) | 0), nextTabs.length - 1);
          setActive(nextTabs[idx].key);
        }
      } else if (!hadTabs) {
        newTab(false);
      }
    }).catch(() => {
      if (!cancelled && !sessionRestored.current) {
        sessionRestored.current = true;
        if (seq.current === 0) newTab(false);
      }
    });
    return () => { cancelled = true; };
  }, [newTab]);

  // Persist tab restore state (primary pane per tab; split partners are never saved).
  const persistSession = useCallback(async () => {
    const list = tabsRef.current;
    if (!list.length) return;
    const entries = await Promise.all(list.map(async (t) => {
      const pk = t.panes[0];
      const h = handles.current.get(pk);
      const info = panesRef.current[pk];
      const liveCwd = h?.session ? await h.session.cwd().catch(() => null) : null;
      const dir = liveCwd || info?.cwd || settings.startDir || '';
      const shell = h?.session?.shell || info?.shell || '';
      const termId = h?.session?.id;
      return { cwd: dir, shell, termId, isActive: t.key === activeRef.current };
    }));
    const valid = entries.filter((x) => x.cwd.length > 0);
    if (!valid.length) return;
    const activeIdx = Math.max(0, valid.findIndex((x) => x.isActive));
    await setSession({
      version: 1,
      chatId: chatIdRef.current || 'default',
      tabs: valid.map(({ cwd, shell, termId }) => (termId != null ? { cwd, shell, termId } : { cwd, shell })),
      activeTab: Math.min(activeIdx, valid.length - 1),
      updated: Date.now(),
    }).catch(() => {});
  }, [settings.startDir]);

  const prevTabCount = useRef(0);
  useEffect(() => {
    if (!tabs.length) return;
    // D2-11: a newly opened tab must survive closing the window right away —
    // persist immediately when the tab count grows, debounce everything else.
    if (tabs.length > prevTabCount.current) {
      prevTabCount.current = tabs.length;
      void persistSession();
      return;
    }
    prevTabCount.current = tabs.length;
    const t = window.setTimeout(() => { void persistSession(); }, 400);
    return () => window.clearTimeout(t);
  }, [tabs, active, sessionDirty, persistSession]);

  useEffect(() => {
    const flush = () => { void persistSession(); };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [persistSession]);
  const activeTab = tabs.find((t) => t.key === active) ?? null;
  const activeHandle = activeTab ? handles.current.get(activeTab.focused) : undefined;

  // ---- chat: Greg's api wrappers (chats.ts / files.ts; the in-memory mock runs in the browser) ----
  const [messages, setMessagesRaw] = useState<ChatMsg[]>([]);
  const messagesRef = useRef<ChatMsg[]>([]);
  // Ref mirror so chat events reduce outside the state updater (updaters must
  // stay pure — StrictMode double-invokes them, which would re-append finals).
  const setMessages = (next: ChatMsg[] | ((ms: ChatMsg[]) => ChatMsg[])) => {
    messagesRef.current = typeof next === 'function' ? (next as (ms: ChatMsg[]) => ChatMsg[])(messagesRef.current) : next;
    setMessagesRaw(messagesRef.current);
  };
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const chatIdRef = useRef<string | null>(null);
  const [draft, setDraft] = useState('');
  const [working, setWorking] = useState(false);
  const [title, setTitleRaw] = useState('New chat');
  const [accessMode, setAccessMode] = useState<AutoMode>('ask');
  const [models, setModels] = useState<string[]>([]);
  const [keyStatus, setKeyStatus] = useState<KeyStatus[]>([]);
  const refreshKeys = useCallback(() => { providerKeysStatus().then(setKeyStatus).catch(() => {}); }, []);
  const auto = accessMode === 'full';
  const [git, setGit] = useState<GitStatus | null>(null);
  const [treeKey, setTreeKey] = useState(0);
  const msgSeq = useRef(1000);
  const streamId = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const cwd = props.cwd ?? (settings.startDir || '~');
  const refreshChats = useCallback(() => { chatsList().then(setChats).catch(() => {}); }, []);
  const refreshGit = useCallback(() => { gitStatus({ cwd }).then(setGit).catch(() => setGit(null)); }, [cwd]);
  const refreshFiles = useCallback(() => { refreshGit(); setTreeKey((k) => k + 1); }, [refreshGit]);
  const loadDir = useCallback((path?: string) => filesList({ cwd, path }), [cwd]);
  const toUi = (m: ChatMessage): ChatMsg => ({ ...m, id: msgSeq.current++ } as ChatMsg);
  const openChat = useCallback(async (id: string) => {
    // A turn waiting on an approval keeps running in the backend; chats_get.pending restores its cards on reopen.
    streamId.current = null; setWorking(false);
    const c = await chatsGet({ chatId: id });
    chatIdRef.current = id; setChatId(id); setTitleRaw(c.title);
    // chats_get.pending: approval cards of a turn still waiting on the user, restored as pending cards (answer with tool_decide)
    const waiting = (c.pending ?? []).flatMap((e): ChatMsg[] => e.type !== 'approval' ? [] : [e.kind === 'command'
      ? { id: msgSeq.current++, role: 'approval', command: e.command, state: 'pending', callId: e.id }
      : { id: msgSeq.current++, role: 'diff', op: e.kind, path: e.path, lines: e.lines, state: 'pending', callId: e.id }]);
    setMessages([...c.messages.map(toUi), ...waiting]);
    setViewRaw((v) => (v === 'term' ? 'split' : v));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    chatsList().then((l) => { setChats(l); if (props.initialChat && l.some((c) => c.id === props.initialChat)) void openChat(props.initialChat); }).catch(() => {});
    autoGet().then((a) => setAccessMode(a.mode)).catch(() => {});
    ollamaStatus().then((st) => setModels(st.models)).catch(() => {});
    refreshKeys();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(refreshGit, [refreshGit]);
  const changeAccess = (mode: AutoMode) => { setAccessMode(mode); autoSet({ mode }).then((a) => setAccessMode(a.mode)).catch(() => flash('Access mode needs the backend')); };
  const toggleAuto = () => changeAccess(auto ? 'ask' : 'full');
  const changeModel = (model: string) => props.setSettings({ ...settings, model });
  const setTitle = (t: string) => { setTitleRaw(t); if (chatIdRef.current) void chatsRename({ chatId: chatIdRef.current, title: t }).then(refreshChats).catch(() => {}); };
  const renameChat = (id: string, t: string) => { if (id === chatIdRef.current) setTitleRaw(t); void chatsRename({ chatId: id, title: t }).then(refreshChats).catch(() => {}); };
  const onChatEvent = (e: ChatEvent) => {
    // Reducer owns streamId: the final `message` replaces the streamed
    // placeholder (see chatStream.ts — do not null streamId before it runs).
    const next = applyChatEvent({ messages: messagesRef.current, streamId: streamId.current }, e, () => msgSeq.current++);
    streamId.current = next.streamId;
    setMessages(next.messages);
    if (e.type === 'error') setWorking(false);
    if (e.type === 'done') { setWorking(false); refreshChats(); refreshFiles(); }
  };
  const send = async (text: string, attachments?: ChatAttachment[]) => {
    setMessages((m) => [...m, { id: msgSeq.current++, role: 'user', text }]);
    setDraft(''); setWorking(true);
    try {
      let id = chatIdRef.current;
      if (!id) { const c = await chatsCreate(text.slice(0, 40)); id = c.id; chatIdRef.current = id; setChatId(id); setTitleRaw(c.title); refreshChats(); }
      else if (title === 'New chat') setTitle(text.slice(0, 40));
      const turnChat = id; // events of a turn that belongs to a chat we have since left must not land in the open one
      chatSend({ chatId: id, text, attachments }).onmessage = (e) => { if (chatIdRef.current === turnChat) onChatEvent(e); else if (e.type === 'done') refreshChats(); };
    } catch (err) { onChatEvent({ type: 'error', message: String(err) }); }
  };
  const stop = () => { if (chatIdRef.current) void chatStop({ chatId: chatIdRef.current }).catch(() => {}); setWorking(false); }; // streamId stays: backend sends partial reply as final message, reducer replaces placeholder, done clears it
  const deleteChat = async (id: string) => {
    await chatsDelete({ chatId: id }).catch(() => false);
    if (id === chatIdRef.current) newChat(true);
    refreshChats();
  };
  const newChat = (silent = false) => { if (!silent) stop(); chatIdRef.current = null; setChatId(null); setMessages([]); setTitleRaw('New chat'); setDraft(''); setViewRaw((v) => (v === 'term' ? 'split' : v)); setTimeout(() => inputRef.current?.focus(), 0); };
  const chatMarkdown = () => messages.map((m) => {
    switch (m.role) {
      case 'user': return `**You:** ${m.text}`;
      case 'ai': return `${m.text}${m.code ? `\n\n\`\`\`\n${m.code}\n\`\`\`` : ''}`;
      case 'cmd': return `\`$ ${m.command}\` (exit ${m.code})${m.output ? `\n\n\`\`\`\n${m.output}\n\`\`\`` : ''}`;
      case 'approval': return `\`$ ${m.command}\` (${m.state})`;
      default: return `${m.op} \`${m.path}\` (${m.state})`;
    }
  }).join('\n\n');
  // Run/Apply = approve, Deny = deny, Always run = approve + remember (Greg's tool_decide).
  const decide = (id: number, d: 'approved' | 'denied' | 'always') => {
    const m = messages.find((x) => x.id === id);
    if (!m || (m.role !== 'approval' && m.role !== 'diff')) return;
    setMessages((ms) => ms.map((x) => (x.id === id && (x.role === 'approval' || x.role === 'diff') ? { ...x, state: d } : x)));
    if (m.callId) void toolDecide({ id: m.callId, decision: d === 'denied' ? 'deny' : 'approve', ...(d === 'always' ? { remember: true } : null) }).catch(() => {});
  };
  // Post-edit diff card: Keep drops the revert snapshot, Revert restores the file.
  const diffAction = (id: number, action: 'revert' | 'keep') => {
    const m = messages.find((x) => x.id === id);
    if (!m || m.role !== 'diff' || !m.revertId) return;
    const run = action === 'revert' ? diffRevert(m.revertId) : diffKeep(m.revertId);
    void run.then(() => {
      setMessages((ms) => ms.map((x) => (x.id === id && x.role === 'diff'
        ? { ...x, state: action === 'revert' ? 'reverted' as const : 'kept' as const } : x)));
      flash(action === 'revert' ? 'File reverted' : 'Change kept');
      refreshFiles();
    }).catch((e) => flash(String(e)));
  };
  const copyChat = () => { void writeClipboardText(chatMarkdown()).catch(() => {}); flash('Chat copied'); };
  const askAi = (text: string) => {
    setViewRaw((v) => (v === 'term' ? 'split' : v));
    setDraft((d) => `${d ? d + '\n\n' : ''}\`\`\`\n${text}\n\`\`\`\nWhat does this mean?`);
    setTimeout(() => inputRef.current?.focus(), 30);
  };
  const sendToTerminal = (cmd: string) => {
    if (!activeHandle?.session) { flash('No terminal open'); return; }
    setViewRaw((v) => (v === 'chat' ? 'split' : v));
    activeHandle.session.write(cmd);
    setTimeout(() => activeHandle.xterm?.term.focus(), 30);
  };

  // ---- shortcuts ---------------------------------------------------------------
  const toggleView = useCallback(() => setViewRaw((v) => (v === 'chat' ? 'split' : 'chat')), []);
  const onPaneShortcut = useCallback((pk: number, a: PaneShortcut) => {
    const t = tabOfPane(pk);
    if (a === 'newTab') newTab();
    else if (a === 'closeTab' && t) { if (t.panes.length > 1) closePane(t.key, pk); else closeTab(t.key); }
    else if (a === 'toggleView') toggleView();
    else if (a === 'split' && t) split(t.key);
    else if (a === 'search') setSearchOpen(true);
  }, [newTab, closeTab, toggleView, split]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (k === 'escape' && (paletteOpen || settingsOpen)) { e.preventDefault(); setPaletteOpen(false); setSettingsOpen(false); return; }
      // Like v0.3.9, keys typed inside the terminal panel belong to the shell (Ctrl+K = kill-line).
      if (target?.closest?.('.pt-termpanel')) return;
      if (mod && k === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); }
      else if (mod && k === 'n') { e.preventDefault(); newChat(); }
      else if (mod && k === ',') { e.preventDefault(); openSettings(); }
      else if (mod && k === 'b') { e.preventDefault(); setSidebar((s) => !s); }
      else if (mod && k === '`') { e.preventDefault(); toggleView(); }
      else if (mod && e.shiftKey && k === 't') { e.preventDefault(); newTab(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // Ctrl+= / Ctrl+- / Ctrl+0 zoom (Electron's View menu in v0.3.9), capture phase so it
  // also works with focus in the terminal; same steps as Greg's dev1 App (1.2^level).
  const zoom = useRef(Number(localStorage.getItem(LS.zoom)) || 0);
  useEffect(() => {
    const apply = (lvl: number) => {
      zoom.current = Math.min(9, Math.max(-8, lvl));
      localStorage.setItem(LS.zoom, String(zoom.current));
      void setZoom(Math.pow(1.2, zoom.current)).catch(() => {});
    };
    if (zoom.current) apply(zoom.current);
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      let hit = true;
      if (k === '=' || k === '+' || e.code === 'NumpadAdd') apply(zoom.current + 0.5);
      else if (k === '-' || k === '_' || e.code === 'NumpadSubtract') apply(zoom.current - 0.5);
      else if (k === '0' && !e.shiftKey) apply(0);
      else if (e.shiftKey && k === 'r') location.reload();
      else hit = false;
      if (hit) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ---- palette (v0.3.9 command list) ------------------------------------------------
  const commands: PaletteCommand[] = [
    { label: 'New chat', keys: 'Ctrl+N', run: () => newChat() },
    { label: 'Switch to Chat view', run: () => setView('chat') },
    { label: 'Switch to Split view', run: () => setView('split') },
    { label: 'Switch to Terminal view', run: () => setView('term') },
    { label: 'New terminal tab', keys: 'Ctrl+Shift+T', run: () => newTab() },
    { label: 'Split terminal', keys: 'Ctrl+Shift+D', keywords: 'pane unsplit', run: () => { if (activeTab) split(activeTab.key); setViewRaw((v) => (v === 'chat' ? 'split' : v)); } },
    { label: 'Find in terminal', keys: 'Ctrl+F', keywords: 'search', run: () => { setViewRaw((v) => (v === 'chat' ? 'split' : v)); setSearchOpen(true); } },
    { label: 'Toggle sidebar', keys: 'Ctrl+B', run: () => setSidebar((s) => !s) },
    { label: 'Open settings', keys: 'Ctrl+,', run: openSettings },
    { label: layout === 'stacked' ? 'Layout: chat beside the terminal' : 'Layout: chat above the terminal (v0.3.9)', keywords: 'side by side stacked layout', run: () => setLayout((l) => (l === 'stacked' ? 'side' : 'stacked')) },
    { label: 'Copy chat', run: copyChat },
    { label: 'Copy last code block', keys: 'Ctrl+Shift+C', keywords: 'code copy clipboard', run: () => { const c = [...messages].reverse().find((m) => m.role === 'ai' && m.code); if (c && c.role === 'ai') { void writeClipboardText(c.code!).catch(() => {}); flash('Code copied'); } } },
    { label: 'Export chat', note: 'dev4', run: () => flash('Export arrives with chats in dev4') },
    { label: 'Ask AI about terminal selection', run: () => { const x = activeHandle?.xterm; if (x) askAi(x.term.getSelection() || '(no selection)'); } },
    { label: 'Pull current agent model', note: 'dev4', run: () => flash('Model pulls arrive in dev4') },
    { label: 'Draft changelog entry from diff', keywords: 'git changelog', note: 'dev4', run: () => flash('Slash commands arrive in dev3/dev4') },
    { label: 'Summarize a PR…', keywords: 'git pr pull request', note: 'dev4', run: () => { setDraft('/pr '); setTimeout(() => inputRef.current?.focus(), 30); } },
    { label: 'Toggle Full-Access', run: () => toggleAuto() },
    { label: 'Focus chat input', run: () => { setViewRaw((v) => (v === 'term' ? 'split' : v)); setTimeout(() => inputRef.current?.focus(), 30); } },
    { label: 'Focus search', run: () => { setSidebar(true); setTimeout(() => (document.querySelector('.pt-search') as HTMLInputElement | null)?.focus(), 60); } },
  ];

  // ---- test hook (same surface as Greg's dev1 App for Timmy's bench) ----------------
  useEffect(() => {
    (window as unknown as { __portal: unknown }).__portal = {
      tabs: () => tabs.map((t, i) => ({ key: t.key, title: panes[t.focused]?.title || `Terminal ${i + 1}`, sessionId: handles.current.get(t.focused)?.session?.id ?? null, panes: t.panes.length })),
      active: () => active,
      renderer: () => renderer,
      lastBlock: () => lastBlock,
      write: (text: string) => { const s = activeHandle?.session; s?.write(text); return !!s; },
      buffer: () => {
        const x = activeHandle?.xterm;
        if (!x) return '';
        const b = x.term.buffer.active; const out: string[] = [];
        for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '');
        return out.join('\n').trimEnd();
      },
      dims: () => (activeTab ? activeTab.panes.map((k) => { const x = handles.current.get(k)?.xterm?.term; return x ? { pane: k, cols: x.cols, rows: x.rows } : null; }) : []),
      newTab: () => newTab(),
      saveSession: () => persistSession(),
      zoomLevel: () => zoom.current,
      split: () => activeTab && split(activeTab.key),
      setView,
      openPalette: () => setPaletteOpen(true),
      closePalette: () => setPaletteOpen(false),
      glass: () => (window as unknown as { __portalGlass?: unknown }).__portalGlass,
    };
  });

  // ---- layout springs -------------------------------------------------------------------
  const workRef = useRef<HTMLDivElement>(null);
  const [work, setWork] = useState({ w: 900, h: 600 });
  useLayoutEffect(() => {
    const el = workRef.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setWork({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const workH = work.h;
  const GAP = 10;
  const sideBySide = layout === 'side';
  const total = sideBySide ? work.w : work.h; // size along the stacking axis
  const splitH = Math.max(140, Math.min(termH, workH * 0.78));
  const splitTerm = sideBySide ? Math.max(200, total - Math.min(420, total * 0.42) - GAP) : splitH;
  const termTarget = view === 'chat' ? 0 : view === 'split' ? splitTerm : total;
  const [termHS] = useSpring(termTarget, { stiffness: 260, damping: 28 });
  const [sideW] = useSpring(sidebar ? 248 : 0, { stiffness: 300, damping: 30 });
  const termShown = termHS > 40;
  const chatH = Math.max(0, total - termHS - (termHS > 1 && termHS < total - 1 ? GAP : 0));
  const chatReveal = Math.min(1, chatH / 160);
  const axis = sideBySide ? 'width' : 'height';

  const drag = useRef<{ y: number; h: number } | null>(null);
  const onDragStart = (e: React.PointerEvent) => { drag.current = { y: e.clientY, h: splitH }; (e.target as HTMLElement).setPointerCapture(e.pointerId); };
  const onDragMove = (e: React.PointerEvent) => { if (drag.current) setTermH(Math.round(Math.max(140, Math.min(workH * 0.78, drag.current.h + drag.current.y - e.clientY)))); };
  const onDragEnd = () => { if (drag.current) { drag.current = null; localStorage.setItem(LS.termH, String(termH)); } };


  return (
    <UiCtx.Provider value={tokens}>
      <SquircleDom />
      <div className={`pt-app ${g.light ? 'pt-light' : ''}`} data-view={view} data-glass={mode} data-layout={layout}
        style={{ ['--pt-chat-font' as string]: `${settings.chatFont || 15}px`, ['--pt-chat-family' as string]: settings.chatFontFamily === 'system' ? 'var(--pt-sans)' : MONO_STACKS[settings.chatFontFamily] }}>
        <div className="pt-sidebar-wrap" style={{ width: sideW, marginRight: sideW > 1 ? GAP : 0 }}>
          <Sidebar width={sideW} model={settings.model} chats={chats} loadDir={loadDir} treeKey={treeKey} git={git} cwd={cwd} activeChat={chatId ?? undefined} onOpenChat={openChat} onDeleteChat={deleteChat} onRenameChat={renameChat} onRefreshFiles={refreshFiles} side={side} setSide={setSide}
            onNewChat={() => newChat()} onOpenSettings={openSettings} />
        </div>
        <main className="pt-main">
          <Header view={view} setView={setView} title={title} setTitle={setTitle} cwd={cwd} git={git}
            auto={auto} onToggleAuto={toggleAuto} onToggleSidebar={() => setSidebar((s) => !s)} onPalette={() => setPaletteOpen(true)}
            onCopyChat={copyChat} onExport={() => flash('Export arrives with chats in dev4')} version={info?.version} />
          <div className={`pt-work ${sideBySide ? 'side' : ''}`} ref={workRef}>
            <div className="pt-chat-wrap" style={{ [axis]: chatH, [sideBySide ? 'marginLeft' : 'marginBottom']: termHS > 1 && chatH > 1 ? GAP : 0 }}>
              {chatH > 4 && (
                <ChatPanel ref={inputRef} messages={messages} working={working} draft={draft} setDraft={setDraft} onSend={send} onStop={stop}
                  onSendToTerminal={sendToTerminal} onDecide={decide} onDiffAction={diffAction} snippets={settings.snippets ?? []} reveal={chatReveal}
                  accessMode={accessMode} onAccessMode={changeAccess} model={settings.model} models={modelGroups(models, keyStatus)} onModel={changeModel} />
              )}
            </div>
            <div className="pt-term-wrap" style={{ [axis]: termHS }}>
              {view === 'split' && termShown && !sideBySide && (
                <div className="pt-resize" title="Drag to resize" onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd} />
              )}
              <TerminalPanel tabs={tabs} active={active} panes={panes} visible={termShown} view={view} settings={settings}
                forceRenderer={props.forceRenderer ?? null} handles={handles} overlayOpen={overlayOpen} setActive={setActive} onNewTab={() => newTab()} onCloseTab={closeTab}
                onSplit={split} onClosePane={closePane} onPaneClosed={paneClosed} onFocusPane={focusPane} onAskAi={askAi}
                onHide={() => setView('chat')} onRenderer={setRenderer} onShortcut={onPaneShortcut} onPaneEvent={paneEvent}
                searchOpen={searchOpen} setSearchOpen={setSearchOpen} />
            </div>
          </div>
        </main>
        {(props.badge !== undefined ? props.badge : !inTauri() ? 'browser preview · mock PTY' : null) && (
          <div className="pt-badge">{props.badge !== undefined ? props.badge : 'browser preview · mock PTY'}{renderer ? ` · xterm ${renderer}` : ''} · glass {mode}</div>
        )}
        {toast && <div className="pt-toast" role="status">{toast}</div>}
        {hotfixReady && (
          <div className="pt-toast pt-hotfix-toast" role="status">
            <span>Hotfix #{hotfixReady.id} downloaded{hotfixReady.notes ? ` — ${hotfixReady.notes}` : ''}. Applies on restart.</span>
            <button type="button" className="pt-btn small solid" onClick={() => location.reload()}>Apply now</button>
            <button type="button" className="pt-btn small" onClick={() => setHotfixReady(null)}>Later</button>
          </div>
        )}
        {update && (
          <GlassPanel layer={1} className="pt-update-banner" radius={corner('xl')} tint={tokens.overlayTint} strength={1} bezel={14} chroma={0.3} frost={3} shadow={0.5} role="dialog" aria-label={`Update available: Portal Terminal ${update.version}`}>
            <div className="pt-update-text">
              <b>Portal Terminal {update.version} is available</b>
              <span>You have {update.currentVersion}.{' '}
                {updPhase === 'downloading' && 'Downloading and installing automatically…'}
                {updPhase === 'ready' && 'Installed — restart to update, or just quit and relaunch.'}
                {updPhase === 'error' && 'Auto-install hit a snag.'}
                {updPhase === 'manual' && 'Download from the release page.'}
              </span>
            </div>
            {parseReleaseNotes(update.notes).map((sec) => (
              <div className="pt-update-notes" key={sec.title}>
                <h4>{sec.title}</h4>
                <ul>{sec.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
              </div>
            ))}
            {(updPhase === 'downloading' || updPhase === 'ready') && (
              <>
                <div className="pt-setup-bar" role="progressbar" aria-valuenow={updPct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
                  <i className={updPhase === 'ready' ? 'done' : ''} style={{ width: `${updPct ?? 8}%` }} />
                </div>
                <div className="pt-setup-meta">
                  <span>{updPhase === 'ready' ? 'Ready — applies on relaunch' : 'Downloading update…'}</span>
                  <span className="pt-setup-pct">{updPct == null ? '…' : `${updPct}%`}</span>
                </div>
              </>
            )}
            {updPhase === 'error' && updError && <p className="pt-setup-note pt-setup-error">{updError}</p>}
            <div className="pt-update-actions">
              <button className="pt-btn" onClick={() => { void openReleaseUrl(update.releaseUrl).catch(() => {}); }}>View release</button>
              <button className="pt-btn" onClick={dismissUpdate}>Later</button>
              {updPhase === 'ready' && (
                <button className="pt-btn solid" onClick={() => { void relaunchApp().catch(() => flash('Quit and relaunch to apply the update')); }}>Restart to update</button>
              )}
              {updPhase === 'error' && (
                <button className="pt-btn solid" onClick={() => startAutoInstall(update)}>Retry</button>
              )}
              {updPhase === 'manual' && (
                <button className="pt-btn solid" onClick={() => { void openReleaseUrl(update.releaseUrl).catch(() => {}); }}>Download</button>
              )}
            </div>
          </GlassPanel>
        )}
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
        <SettingsModal open={settingsOpen} settings={settings} onClose={() => { setSettingsOpen(false); refreshKeys(); ollamaStatus().then((st) => setModels(st.models)).catch(() => {}); }} onSave={props.setSettings} flash={flash} version={info?.version} glassActive={mode}
          ollama={ollama} onRunSetup={(reinstall, repull) => { setSettingsOpen(false); setSetupRun({ reinstall, repull }); }}
          onRefreshOllama={() => { void ollamaStatus().then(setOllama).catch(() => {}); }} onModelChange={changeModel} />
        {(setupRun || setupMock) && (
          <OllamaSetup status={ollama} mock={setupMock} reinstall={setupRun?.reinstall} repull={setupRun?.repull}
            onClose={closeSetup} onDone={setupDone} />
        )}
      </div>
    </UiCtx.Provider>
  );
}
