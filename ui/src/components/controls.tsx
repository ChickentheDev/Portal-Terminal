// Small glass controls shared by the panels (Brad).
import React, { useLayoutEffect, useRef, useState } from 'react';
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
        <GlassPanel className="pt-seg-thumb" group={group} order={3} radius={corner('sm')} tint={ui.activeTint} strength={0.7} bezel={7} shadow={0.15} hidden={hidden}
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
      tint={active ? ui.activeTint : ui.chipTint} strength={0.8} bezel={9} shadow={0.18} onClick={disabled ? undefined : onClick} title={title}
      aria-pressed={active} aria-disabled={disabled || undefined}>
      {children}
    </GlassPanel>
  );
}
