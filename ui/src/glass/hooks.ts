import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGlassContext } from './GlassProvider';
import { Spring } from './spring';
import type { SourceRec } from './store';

/**
 * Register a canvas (for example xterm's renderer canvas) as content that
 * overlay glass (layer 1) refracts. Returns markDirty() for non-live sources.
 */
export function useGlassSource(ref: React.RefObject<HTMLCanvasElement>, opts: { live?: boolean; alpha?: number } = {}) {
  const ctx = useGlassContext();
  const key = useRef({}).current;
  const rec = useRef<SourceRec>({ key, canvas: null, ref, live: !!opts.live, dirty: true, alpha: opts.alpha ?? 1 });
  rec.current.live = !!opts.live;
  rec.current.alpha = opts.alpha ?? 1;
  rec.current.ref = ref;
  useLayoutEffect(() => {
    rec.current.canvas = ref.current;
    ctx.store.addSource(rec.current);
    return () => ctx.store.removeSource(key);
  }, [ctx.store, ref, key]);
  // markDirty(): call it right after the source canvas changed (for xterm: inside term.onRender,
  // after copying into the mirror canvas). It only wakes the loop while an overlay is open.
  const store = ctx.store;
  return useCallback(() => {
    rec.current.dirty = true;
    if (ref.current) rec.current.canvas = ref.current;
    store.sourceChanged();
  }, [store, ref]);
}

/**
 * Spring-animated number for driving layout (pane widths, tab positions, merge
 * radius). Re-renders while moving; snaps when reduced motion is on.
 */
export function useSpring(target: number, opts: { stiffness?: number; damping?: number; onVelocity?: (v: number) => void } = {}): [number, number] {
  const { reducedMotion } = useGlassContext();
  const s = useRef<Spring>();
  if (!s.current) s.current = new Spring(target, opts.stiffness ?? 260, opts.damping ?? 24);
  s.current.stiffness = opts.stiffness ?? 260;
  s.current.damping = opts.damping ?? 24;
  const [, force] = useState(0);
  useEffect(() => {
    const sp = s.current!;
    sp.target = target;
    if (reducedMotion) { sp.step(0, true); force((x) => x + 1); return; }
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const moving = sp.step((now - last) / 1000);
      last = now;
      force((x) => x + 1);
      if (moving) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [target, reducedMotion]);
  return [s.current.value, s.current.velocity];
}
