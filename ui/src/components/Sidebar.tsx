// Sidebar: New chat · search · Chats/Files · list · status + Settings (v0.3.9 layout, Brad).
// Files are lazy (files_list returns one level; children load on expand and are cached).
// Chat rows have a menu (Rename / Delete) -> chats_rename / chats_delete.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel } from '../glass';
import { Seg } from './controls';
import { useUi } from './uiContext';
import type { ChatSummary, FileEntry, GitStatus } from '../api';
import { corner } from './corners';
import { FocusRing } from './FocusRing';

interface Props {
  width: number;
  model: string;
  chats: ChatSummary[];
  /** files_list for one level: undefined path = the working directory root. */
  loadDir: (path?: string) => Promise<FileEntry[]>;
  /** Bump to drop the cache and reload (Refresh, after a turn). */
  treeKey: number;
  git: GitStatus | null;
  cwd: string;
  activeChat?: string;
  onOpenChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onRefreshFiles: () => void;
  onNewChat: () => void;
  onOpenSettings: () => void;
  side: 'chats' | 'files';
  setSide: (s: 'chats' | 'files') => void;
}

const ROOT = '';

function ChatRow({ c, active, onOpen, onDelete, onRename }: { c: ChatSummary; active: boolean; onOpen: () => void; onDelete: () => void; onRename: (t: string) => void }) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setMenu(false); setConfirm(false); } };
    window.addEventListener('pointerdown', off, true);
    return () => window.removeEventListener('pointerdown', off, true);
  }, [menu]);
  if (edit !== null) {
    const done = (ok: boolean) => { if (ok && edit.trim() && edit.trim() !== c.title) onRename(edit.trim()); setEdit(null); };
    return <FocusRing r="sm" className="pt-item-edit-wrap"><input className="pt-item-edit" autoFocus value={edit} aria-label="Chat name" onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); }} /></FocusRing>;
  }
  return (
    <div ref={ref} className={`pt-item ${active ? 'active' : ''}`} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <span className="pt-item-title">{c.title}</span>
      <button className="pt-item-more" aria-label={`Chat menu: ${c.title}`} aria-haspopup="menu" aria-expanded={menu} onClick={(e) => { e.stopPropagation(); setMenu((m) => !m); setConfirm(false); }}>⋯</button>
      {menu && (
        <div className="pt-item-menu" role="menu" onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => { setMenu(false); setEdit(c.title); }}>Rename</button>
          <button role="menuitem" className="danger" onClick={() => { if (confirm) { setMenu(false); setConfirm(false); onDelete(); } else setConfirm(true); }}>{confirm ? 'Click again to delete' : 'Delete'}</button>
        </div>
      )}
    </div>
  );
}

export function Sidebar({ width, model, chats: allChats, loadDir, treeKey, git, cwd, activeChat, onOpenChat, onDeleteChat, onRenameChat, onRefreshFiles, onNewChat, onOpenSettings, side, setSide }: Props) {
  const ui = useUi();
  const [q, setQ] = useState('');
  const chats = useMemo(() => allChats.filter((c) => c.title.toLowerCase().includes(q.toLowerCase())), [allChats, q]);
  const groups = useMemo(() => {
    const day = 86400000, start = new Date().setHours(0, 0, 0, 0);
    const label = (t: number) => (t >= start ? 'Today' : t >= start - day ? 'Yesterday' : t >= start - 7 * day ? 'Previous 7 days' : 'Older');
    const m = new Map<string, ChatSummary[]>();
    for (const c of [...chats].sort((x, y) => y.updatedAt - x.updatedAt)) m.set(label(c.updatedAt), [...(m.get(label(c.updatedAt)) ?? []), c]);
    return [...m.entries()];
  }, [chats]);

  // ---- lazy file tree: cache[path] = entries of that folder; loading/open/failed are sets of folder paths ----
  const [cache, setCache] = useState<Record<string, FileEntry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const cacheRef = useRef(cache); cacheRef.current = cache;
  const inflight = useRef(new Set<string>());
  const toggle = (set: Set<string>, k: string, on: boolean) => { const n = new Set(set); if (on) n.add(k); else n.delete(k); return n; };
  const load = useCallback((path: string) => {
    if (cacheRef.current[path] || inflight.current.has(path)) return;
    inflight.current.add(path);
    setLoading((l) => toggle(l, path, true)); setFailed((f) => toggle(f, path, false));
    loadDir(path === ROOT ? undefined : path)
      .then((es) => setCache((c) => ({ ...c, [path]: es })))
      .catch(() => setFailed((f) => toggle(f, path, true)))
      .finally(() => { inflight.current.delete(path); setLoading((l) => toggle(l, path, false)); });
  }, [loadDir]);
  const openRef = useRef(open); openRef.current = open;
  useEffect(() => { // Refresh / cwd change: drop the cache, reload the root and every folder still open
    setCache({}); cacheRef.current = {}; inflight.current.clear();
    if (side === 'files') { load(ROOT); openRef.current.forEach((p) => load(p)); }
  }, [treeKey, loadDir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (side === 'files') load(ROOT); }, [side, load]);
  const expand = (e: FileEntry) => { const on = !open.has(e.path); setOpen((o) => toggle(o, e.path, on)); if (on) load(e.path); };

  const rows = useMemo(() => {
    const out: { e: FileEntry; depth: number }[] = [];
    const walk = (path: string, depth: number) => { for (const e of cache[path] ?? []) { out.push({ e, depth }); if (e.kind === 'dir' && open.has(e.path)) walk(e.path, depth + 1); } };
    walk(ROOT, 0);
    return out;
  }, [cache, open]);
  // git_status.files -> badges: exact path for files, a dot on folders that contain changes
  const badge = useMemo(() => new Map((git?.files ?? []).map((f) => [f.path, f.status])), [git]);
  const dirtyDir = (p: string) => !!git?.files.some((f) => f.path.startsWith(p + '/'));
  if (width < 2) return null;
  return (
    <GlassPanel as="aside" className="pt-sidebar" radius={corner('2xl')} tint={ui.panelTint} strength={1.1} frost={1.2} order={0}
      style={{ opacity: Math.min(1, width / 120) }} aria-label="Sidebar">
      <div className="pt-side-top">
        <GlassPanel as="button" className="pt-btn-new" radius={corner('lg')} interactive order={2} tint={ui.solidTint} strength={0.6} bezel={8} shadow={0.25}
          onClick={onNewChat} title="New chat (Ctrl+N)">New chat</GlassPanel>
        <FocusRing r="sm" className="pt-search-wrap"><input className="pt-search" type="search" placeholder="Search chats" spellCheck={false} autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} /></FocusRing>
        <Seg group="side-seg" label="Sidebar" className="pt-seg-block" items={[{ v: 'chats', label: 'Chats', title: 'Past chats' }, { v: 'files', label: 'Files', title: 'Files in the working directory' }]}
          value={side} onChange={setSide} />
      </div>
      {side === 'files' ? (
        <div className="pt-tree" aria-label="Files in the working directory">
          <div className="pt-files-head"><span title={cwd}>{cwd}</span><button className="pt-link" title="Refresh the file tree and git status" onClick={onRefreshFiles}>Refresh</button></div>
          {rows.map(({ e, depth }) => {
            const st = badge.get(e.path), dir = e.kind === 'dir', isOpen = open.has(e.path);
            return (
              <div key={e.path} className={`pt-tree-row ${dir ? 'dir' : ''} ${e.ignored ? 'ignored' : ''}`} style={{ ['--depth' as string]: depth }} role="treeitem"
                aria-expanded={dir ? isOpen : undefined} title={e.ignored ? `${e.path} (ignored by git)` : e.path} tabIndex={0}
                onClick={() => { if (dir) expand(e); }} onKeyDown={(ev) => { if (dir && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); expand(e); } }}>
                <span className="pt-caret">{dir ? (loading.has(e.path) ? <i className="pt-spin" aria-label="Loading" /> : isOpen ? '▾' : '▸') : ''}</span>
                <span className="pt-name">{e.name}</span>
                {st && <span className={`pt-git pt-git-${st === '?' ? 'U' : st}`} title={`git: ${st}`}>{st}</span>}
                {!st && dir && dirtyDir(e.path) && <span className="pt-git pt-git-dir" title="Contains changes">●</span>}
              </div>
            );
          })}
          {loading.has(ROOT) && !rows.length && <div className="pt-empty-note"><i className="pt-spin" /> Loading…</div>}
          {failed.has(ROOT) && !rows.length && <div className="pt-empty-note">Could not read this folder (files_list needs dev3 in the app).</div>}
          {!loading.has(ROOT) && !failed.has(ROOT) && cache[ROOT] && !rows.length && <div className="pt-empty-note">This folder is empty.</div>}
          {[...failed].filter((p) => p !== ROOT).length > 0 && <div className="pt-empty-note">Some folders could not be read.</div>}
        </div>
      ) : (
        <nav className="pt-chats" aria-label="Past chats">
          {groups.length ? groups.map(([g, items]) => (
            <div key={g}>
              <div className="pt-group-label">{g}</div>
              {items.map((c) => <ChatRow key={c.id} c={c} active={c.id === activeChat} onOpen={() => onOpenChat(c.id)} onDelete={() => onDeleteChat(c.id)} onRename={(t) => onRenameChat(c.id, t)} />)}
            </div>
          )) : <div className="pt-empty-note">{q ? 'No chats match.' : 'Chats you start appear here.'}</div>}
        </nav>
      )}
      <div className="pt-side-bottom">
        <span className="pt-status" title="Ollama connection (dev4)"><i />{model}</span>
        <GlassPanel as="button" className="pt-settings-btn" radius={corner('pill')} interactive order={2} tint={ui.chipTint} strength={0.9} bezel={9} shadow={0.2}
          onClick={onOpenSettings} title="Settings (Ctrl+,)">Settings</GlassPanel>
      </div>
    </GlassPanel>
  );
}
