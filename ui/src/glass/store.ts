import { Spring } from './spring';
import type { PanelGPU } from './renderer';
import type { FallbackReason, GlassSetting } from './config';
import type { PerfVerdict } from './perf';

export interface PanelConfig {
  radius: number;
  tint: [number, number, number, number];
  refraction: number;
  bezel: number;
  chroma: number;
  frost: number;
  merge: number;
  group?: string;
  layer: number;
  order: number;
  interactive: boolean;
  opacity: number;
  specular: number;
  shadow: number;
  hidden: boolean;
}

export interface PanelRec {
  id: number;
  el: HTMLElement | null;
  cfg: PanelConfig;
  lift: Spring;
  press: Spring;
  lastScale: number;
}

export interface SourceRec {
  key: object;
  canvas: HTMLCanvasElement | null;
  /** Re-read on every frame so a canvas created after mount (xterm's term.open) is picked up. */
  ref?: { readonly current: HTMLCanvasElement | null };
  live: boolean;
  dirty: boolean;
  alpha: number;
}

export interface GlassStats {
  mode: 'webgl2' | 'fallback';
  /** Why glass fell back ('perf' | 'context-lost' | 'no-webgl2' | 'user'), null in webgl2 mode. */
  reason: FallbackReason | null;
  /** DOM squircle implementation in use: CSS corner-shape ('native') or SVG/clip-path ('svg'; ?forceSvg). */
  squircle?: 'native' | 'svg';
  /** Effective glass setting after overrides. */
  glass: GlassSetting;
  /** Redraws (same as rendered). Cumulative for the page. */
  redraws: number;
  perfThresholdMs: number;
  /** Perf monitor state ('auto' only). */
  perf: null | { probing: boolean; avgMs: number; thresholdMs: number; verdict?: PerfVerdict };
  /** Test hooks. forceFallback(): plain fallback (reason 'user'). restore(): back to WebGL2, perf fallback off for the session. */
  forceFallback: () => void;
  restore: () => void;
  setThreshold: (ms: number) => void;
  renderer: string;
  /** Glass loop ticks (cumulative). */
  frames: number;
  /** Frames actually rendered (cumulative). */
  rendered: number;
  avgFrameMs: number;   // rAF-to-rAF interval
  p95FrameMs: number;
  avgCpuMs: number;     // JS time spent in the glass tick (includes GL command submission)
  avgGpuSyncMs: number; // with measure=true: time until a 1px readback returns (full GPU cost of the frame)
  panels: number;
  overlayPanels: number;
  /** Panels actually drawn in the last rendered frame (all layers, incl. lower layers redrawn by the overlay). */
  drawnPanels?: number;
  /** Draw chunks used in the last rendered frame (>1 per layer when a layer holds more than MAX_PANELS). */
  chunks?: number;
  /** True while the render loop is stopped because nothing is changing. */
  idle?: boolean;
  /** Times the renderer recovered after webglcontextrestored. */
  restores?: number;
}

let nextId = 1;

export class GlassStore {
  panels = new Map<number, PanelRec>();
  sources = new Map<object, SourceRec>();
  version = 0; // bumped when membership changes
  /** Set by GlassProvider: force a re-render next frame. */
  onInvalidate: (() => void) | null = null;
  /** Set by GlassProvider: run a cheap check next frame (re-render only if geometry changed). */
  onPoke: (() => void) | null = null;
  /** True while at least one overlay (layer 1) panel is visible; sources only matter then. */
  overlayActive = false;
  private ro: ResizeObserver | null = null;

  invalidate() { this.onInvalidate?.(); }
  poke() { this.onPoke?.(); }
  /** A registered source changed. Only costs a frame while an overlay is open. */
  sourceChanged() { if (this.overlayActive) this.onPoke?.(); }

  /** Watch a panel element's size so resizes wake the render loop. */
  observe(el: Element) {
    if (!this.ro && typeof ResizeObserver !== 'undefined') this.ro = new ResizeObserver(() => this.poke());
    this.ro?.observe(el);
  }
  unobserve(el: Element) { this.ro?.unobserve(el); }

  addPanel(cfg: PanelConfig): PanelRec {
    const rec: PanelRec = { id: nextId++, el: null, cfg, lift: new Spring(0, 520, 26), press: new Spring(0, 700, 30), lastScale: 1 };
    this.panels.set(rec.id, rec);
    this.version++;
    this.invalidate();
    return rec;
  }
  removePanel(id: number) {
    const rec = this.panels.get(id);
    if (rec?.el) this.unobserve(rec.el);
    this.panels.delete(id); this.version++;
    this.invalidate();
  }

  addSource(rec: SourceRec) { this.sources.set(rec.key, rec); this.invalidate(); }
  removeSource(key: object) { this.sources.delete(key); this.invalidate(); }

  /** Collect GPU panel data per layer, sorted so groups are contiguous. */
  collect(dt: number, snap: boolean): { layers: PanelGPU[][]; moving: boolean; sig: string } {
    const groupIds = new Map<string, number>();
    const groupOrder = new Map<number, number>();
    const items: { gpu: PanelGPU; layer: number; order: number; idx: number }[] = [];
    let moving = false;
    let idx = 0;
    // pass 1: springs + transforms (writes)
    for (const rec of this.panels.values()) {
      if (rec.lift.step(dt, snap)) moving = true;
      if (rec.press.step(dt, snap)) moving = true;
      if (rec.el && rec.cfg.interactive) {
        const s = 1 + 0.03 * rec.lift.value - 0.035 * rec.press.value;
        if (Math.abs(s - rec.lastScale) > 1e-4) {
          rec.el.style.transform = s === 1 ? '' : `scale(${s.toFixed(4)})`;
          rec.lastScale = s;
        }
      }
    }
    // pass 2: reads
    for (const rec of this.panels.values()) {
      const el = rec.el, c = rec.cfg;
      if (!el || !el.isConnected || c.hidden || c.opacity <= 0.001) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 0.5 || r.height < 0.5) continue;
      const key = c.group ?? `#${rec.id}`;
      let gid = groupIds.get(key);
      if (gid === undefined) { gid = groupIds.size; groupIds.set(key, gid); }
      groupOrder.set(gid, Math.min(groupOrder.get(gid) ?? Infinity, c.order));
      items.push({
        layer: c.layer, order: c.order, idx: idx++,
        gpu: {
          rect: [r.left, r.top, r.width, r.height],
          radius: c.radius * (r.width / Math.max(el.offsetWidth || r.width, 1)),
          merge: c.merge, group: gid, bezel: c.bezel, tint: c.tint,
          refraction: c.refraction, chroma: c.chroma, frost: c.frost, opacity: c.opacity,
          lift: rec.lift.value, press: rec.press.value, specular: c.specular, shadow: c.shadow,
        },
      });
    }
    items.sort((a, b) => (groupOrder.get(a.gpu.group)! - groupOrder.get(b.gpu.group)!) || (a.gpu.group - b.gpu.group) || (a.idx - b.idx));
    const layers: PanelGPU[][] = [[], []];
    let sig = '';
    for (const it of items) {
      const L = Math.min(Math.max(it.layer, 0), 1);
      layers[L].push(it.gpu);
      const g = it.gpu;
      sig += `${L}${g.rect[0].toFixed(1)},${g.rect[1].toFixed(1)},${g.rect[2].toFixed(1)},${g.rect[3].toFixed(1)},${g.merge.toFixed(2)},${g.opacity.toFixed(3)},${g.tint[3]},${g.radius};`;
    }
    return { layers, moving, sig };
  }
}
