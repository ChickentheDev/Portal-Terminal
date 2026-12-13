// ⌘K command palette on overlay glass (layer 1, Brad). It refracts the base glass,
// the backdrop and the mirrored terminal canvases. Tint and frost are higher than
// the prototype so busy terminal text behind it reads as calm texture, not noise,
// and the rim bend is gentler + narrower so the first terminal row is not magnified
// into a double image under the input (Timmy G-02).
import { useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel, useSpring } from '../glass';
import { useUi } from './uiContext';
import { corner } from './corners';
import { FocusRing } from './FocusRing';

export interface PaletteCommand { label: string; keys?: string; keywords?: string; run: () => void; note?: string }

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: PaletteCommand[] }) {
  const ui = useUi();
  const [t] = useSpring(open ? 1 : 0, { stiffness: 380, damping: 26 });
  const [sel, setSel] = useState(0);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const words = q.split(/\s+/);
    return commands.filter((c) => { const h = `${c.label} ${c.keywords ?? ''}`.toLowerCase(); return words.every((w) => h.includes(w)); });
  }, [query, commands]);
  useEffect(() => {
    if (open) {
      restore.current = document.activeElement as HTMLElement | null;
      setQuery(''); setSel(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (restore.current) { restore.current.focus?.(); restore.current = null; }
  }, [open]);
  useEffect(() => { listRef.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  if (!open && t < 0.01) return null;
  const tt = Math.max(0, Math.min(1, t));
  const run = (c: PaletteCommand) => { onClose(); setTimeout(c.run, 0); };
  return (
    <>
      {open && <div className="pt-scrim" onMouseDown={onClose} aria-hidden="true" />}
      <GlassPanel layer={1} className="pt-palette" radius={corner('3xl')} tint={ui.overlayTint} strength={1.0} bezel={16} chroma={0.35} frost={3.2} shadow={0.6} opacity={tt}
        style={{ transform: `translate(-50%, ${(1 - t) * -14}px) scale(${0.94 + 0.06 * t})`, opacity: Math.min(1, tt * 1.3), pointerEvents: open ? 'auto' : 'none' }}
        role="dialog" aria-modal="true" aria-label="Commands"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); onClose(); }
          if (e.key === 'ArrowDown') { setSel((s) => Math.min(list.length - 1, s + 1)); e.preventDefault(); }
          if (e.key === 'ArrowUp') { setSel((s) => Math.max(0, s - 1)); e.preventDefault(); }
          if (e.key === 'Enter' && list[sel]) { e.preventDefault(); run(list[sel]); }
        }}>
        <FocusRing r="lg" className="pt-palette-input-wrap">
          <input ref={inputRef} className="pt-palette-input" placeholder="Type a command…" value={query} spellCheck={false} autoComplete="off"
            onChange={(e) => { setQuery(e.target.value); setSel(0); }} aria-label="Command" />
        </FocusRing>
        <div className="pt-palette-list" role="listbox" ref={listRef}>
          {list.map((c, i) => (
            <div key={c.label} role="option" aria-selected={i === sel} className={`pt-palette-item ${i === sel ? 'sel' : ''}`}
              onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
              <span>{c.label}{c.note && <span className="pt-note"> · {c.note}</span>}</span>{c.keys && <kbd>{c.keys}</kbd>}
            </div>
          ))}
          {!list.length && <div className="pt-empty-note">No matching command.</div>}
        </div>
        <div className="pt-palette-hint">↑↓ navigate · Enter run · Esc close</div>
      </GlassPanel>
    </>
  );
}
