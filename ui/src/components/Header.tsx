// Header: sidebar toggle · chat title · chips · Chat/Split/Terminal switch (v0.3.9 layout, Brad).
import { GlassPanel } from '../glass';
import { Chip, Seg } from './controls';
import { useUi } from './uiContext';
import { LogoMark } from './Logo';
import type { GitStatus } from '../api';
import { corner } from './corners';
import { FocusRing } from './FocusRing';

export type View = 'chat' | 'split' | 'term';

interface Props {
  view: View;
  setView: (v: View) => void;
  title: string;
  setTitle: (t: string) => void;
  cwd: string;
  git: GitStatus | null;
  auto: boolean;
  onToggleAuto: () => void;
  onToggleSidebar: () => void;
  onPalette: () => void;
  onCopyChat: () => void;
  onExport: () => void;
  version?: string;
}

export function Header(p: Props) {
  const ui = useUi();
  const chatOnly = p.view !== 'term';
  return (
    <GlassPanel as="header" className="pt-top" radius={corner('xl')} tint={ui.panelTint} strength={1} order={0} data-tauri-drag-region>
      <button className="pt-icon" onClick={p.onToggleSidebar} title="Toggle sidebar (Ctrl+B)" aria-label="Toggle sidebar">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" /><path d="M6 3v10" /></svg>
      </button>
      <span className="pt-brand" title={`Portal Terminal${p.version ? ' v' + p.version : ''}`}><LogoMark size={20} /></span>
      <FocusRing r="sm" className="pt-title-wrap" style={{ visibility: chatOnly ? 'visible' : 'hidden' }}>
        <input className="pt-title" value={p.title} onChange={(e) => p.setTitle(e.target.value)} spellCheck={false} aria-label="Chat title" />
      </FocusRing>
      <div className="pt-spacer" data-tauri-drag-region />
      {chatOnly && (
        <>
          <Chip title="Working directory. Click to change. (dev3)" className="pt-cwd">
            <span className="pt-cwd-path">{p.cwd}</span>
            {p.git && <span className="pt-git-mini" title={`${p.git.branch}: ${p.git.ahead} ahead, ${p.git.behind} behind, ${p.git.dirty} changed`}> · {p.git.branch}{p.git.ahead ? <> ↑{p.git.ahead}</> : null}{p.git.behind ? <> ↓{p.git.behind}</> : null}{p.git.dirty ? <> <i className="pt-dot" />{p.git.dirty}</> : null}</span>}
          </Chip>
          <Chip title="When on, the AI's commands run without asking" active={p.auto} onClick={p.onToggleAuto}>{p.auto ? 'Auto-run' : 'Ask first'}</Chip>
          <Chip title="Copy this chat as Markdown" onClick={p.onCopyChat}>Copy chat</Chip>
          <Chip title="Export this chat (dev4)" onClick={p.onExport}>Export</Chip>
        </>
      )}
      <Chip title="Commands (Ctrl+K)" onClick={p.onPalette}>Commands ⌘K</Chip>
      <Seg group="view-seg" label="View" value={p.view} onChange={p.setView}
        items={[{ v: 'chat', label: 'Chat' }, { v: 'split', label: 'Split' }, { v: 'term', label: 'Terminal' }]} />
    </GlassPanel>
  );
}
