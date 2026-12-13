// Small glass controls shared by the panels (Brad).
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { writeClipboardText } from '../api';
import { GlassPanel, useSpring } from '../glass';
import { useGlassHidden, useUi } from './uiContext';
import { corner } from './corners';

/** Segmented control whose glass thumb springs (and stretches) to the selected item. */
export function Seg<T extends string>({ items, value, onChange, group, label, className }: {
  items: { v: T; label: string; title?: string }[]; value: T; onChange: (v: T) => void; group: string; label: string; className?: string;
}) {
  const ui = useUi();
  const hidden = useGlassHidden();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [pos, setPos] = useState<{ x: number; w: number }[]>([]);
  useLayoutEffect(() => {
    const m = () => setPos(refs.current.map((b) => ({ x: b?.offsetLeft ?? 0, w: b?.offsetWidth ?? 0 })));
    m();
    const ro = new ResizeObserver(m);
    refs.current.forEach((b) => b && ro.observe(b));
    return () => ro.disconnect();
  }, [items.length]);
  const idx = Math.max(0, items.findIndex((i) => i.v === value));
  const [x, vx] = useSpring(pos[idx]?.x ?? 0, { stiffness: 420, damping: 30 });
  const [w] = useSpring(pos[idx]?.w ?? 0, { stiffness: 420, damping: 30 });
  const stretch = Math.min(Math.abs(vx) * 0.02, 18);
  return (
    <div className={`pt-seg ${className ?? ''}`} role="tablist" aria-label={label}>
      {pos.length > 0 && pos[idx]?.w > 0 && (
        <GlassPanel className="pt-seg-thumb" group={group} order={3} radius={corner('sm')} tint={ui.solidTint} strength={0.7} bezel={7} shadow={0.15} hidden={hidden}
          style={{ left: x - stretch / 2, width: w + stretch }} aria-hidden="true" />
      )}
      {items.map((it, i) => (
        <button key={it.v} ref={(el) => { refs.current[i] = el; }} className={it.v === value ? 'on' : ''} role="tab" aria-selected={it.v === value}
          title={it.title} onClick={() => onChange(it.v)}>{it.label}</button>
      ))}
    </div>
  );
}

/** Pill button on glass (header chips, terminal head chips). */
export function Chip({ children, onClick, active, title, className, disabled }: {
  children: React.ReactNode; onClick?: () => void; active?: boolean; title?: string; className?: string; disabled?: boolean;
}) {
  const ui = useUi();
  const hidden = useGlassHidden();
  return (
    <GlassPanel as="button" hidden={hidden} className={`pt-chip ${active ? 'on' : ''} ${className ?? ''}`} radius={corner('pill')} interactive={!disabled} order={2}
      tint={active ? ui.solidTint : ui.chipTint} strength={0.8} bezel={9} shadow={0.18} onClick={disabled ? undefined : onClick} title={title}
      aria-pressed={active} aria-disabled={disabled || undefined}>
      {children}
    </GlassPanel>
  );
}

/** Text button that copies through Greg's clipboard API (writeClipboardText, unchanged) and confirms with a brief "Copied" (1.4 s). */
export function CopyButton({ text, label = 'Copy', className = 'pt-link', title }: { text: string | (() => string); label?: string; className?: string; title?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const click = () => {
    window.clearTimeout(timer.current);
    void writeClipboardText(typeof text === 'function' ? text() : text)
      .then(() => setState('ok'), () => setState('fail'))
      .finally(() => { timer.current = window.setTimeout(() => setState('idle'), 1400); });
  };
  const done = state === 'ok' ? 'Copied' : state === 'fail' ? 'Failed' : null;
  const shown = state === 'fail' ? 'Failed' : 'Copied'; // idle keeps the (hidden) "Copied" text so the button reserves its width up front
  return (
    <button type="button" className={`${className} pt-copy ${state !== 'idle' ? `is-${state}` : ''}`} onClick={click} title={title}>
      {/* both labels share one grid cell, so the button never changes width when the text swaps */}
      <span className="pt-copy-label" aria-hidden={done ? 'true' : undefined}>{label}</span>
      <span className="pt-copy-done" aria-hidden="true">{state !== 'fail' && <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2 6.5 2.8 2.8L10 3.4" /></svg>}{shown}</span>
      <span className="pt-sr" role="status" aria-live="polite">{done ?? ''}</span>
    </button>
  );
}
