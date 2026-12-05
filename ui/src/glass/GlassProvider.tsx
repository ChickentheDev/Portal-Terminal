import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GlassRenderer, webgl2Supported, type BackdropGPU, type SourceGPU } from './renderer';
import { GlassStore, type GlassStats } from './store';
import { parseColor } from './spring';
import { readOverrides, resolveMode, type FallbackReason, type Failure, type GlassSetting } from './config';
import { DEFAULT_PERF_THRESHOLD_MS, PerfMonitor } from './perf';
import { DEFAULT_CORNER_SMOOTHING } from './sdf';
import { CornerSmoothingContext, SquircleRendererContext, effectiveSquircle, type SquircleRenderer } from './squircle';
import { AA_TEXT, contrastRatio } from './contrast';
import './glass.css';

export type GlassBackdrop = 'solid' | 'aurora' | { image: string };

export interface GlassProviderProps {
  children?: React.ReactNode;
  /**
   * 'solid' (default since 0.1.2): exactly `base`, no gradient/glow/tint. 'aurora': opt-in
   * procedural glow of `accent` (still unless animatedBackdrop). Or a wallpaper image URL.
   */
  backdrop?: GlassBackdrop;
  /** Accent colour. Brand orange #FF7A1A; only used by the opt-in aurora (UI accents live in app CSS). */
  accent?: string;
  /** Backdrop / page colour. Solid black #000 by default. */
  base?: string;
  /**
   * Text/icon colour for anything sitting on an accent (orange) fill: primary buttons, badges.
   * Default near-black #0A0A0A (7.8:1 on #FF7A1A; white is only 2.6:1). Exposed as --pg-on-accent.
   * Warns in the console if it is below 4.5:1 on `accent`.
   */
  onAccent?: string;
  /**
   * DOM squircle implementation: 'auto' (default) uses CSS corner-shape where supported, else SVG.
   * 'svg' forces the SVG/clip-path path everywhere (testing; URL ?forceSvg overrides).
   */
  squircle?: SquircleRenderer;
  /** G2 corner smoothing 0..1 for every glass shape and useSquircle (0 = circular G1). Default 0.6. */
  cornerSmoothing?: number;
  /**
   * 'auto' (default): WebGL2 glass, with the automatic performance fallback (drops to
   * the plain tint fallback for the session if frames are slow). 'on': WebGL2, never
   * falls back for performance. 'off': always the plain tint fallback. Wire this to an
   * app setting. URL ?glass=on|off|auto overrides it (testing).
   */
  glass?: GlassSetting;
  /** Frame-interval budget for the 'auto' fallback, in ms. Default 20. URL ?glassThreshold=NN overrides it. */
  perfThresholdMs?: number;
  /** 'auto' follows prefers-reduced-motion. */
  reducedMotion?: 'auto' | boolean;
  /** Same as glass="off" (kept for compatibility). */
  forceFallback?: boolean;
  /** Cap the canvas device pixel ratio (fill-rate control). Default 1.5. */
  maxDpr?: number;
  /** Deprecated since 0.1.2 (no directional highlights any more); accepted and ignored. */
  light?: [number, number];
  /** z-index of the overlay glass canvas; overlay panels render at overlayZ + 1. */
  overlayZ?: number;
  /** Block on a 1px readback each frame to measure the true GPU frame cost (debug only). */
  measure?: boolean;
  /** Still backdrop. Default TRUE since 0.1.1 (cheap: the loop is fully idle when nothing moves). */
  staticBackdrop?: boolean;
  /** Opt in to the slowly drifting aurora (renders every frame; ignored with reduced motion). Same as staticBackdrop={false}. */
  animatedBackdrop?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export interface GlassContextValue {
  store: GlassStore;
  mode: 'webgl2' | 'fallback';
  /** Why we are in the fallback (null in webgl2 mode). */
  fallbackReason: FallbackReason | null;
  /** Effective setting after overrides. */
  glass: GlassSetting;
  forceFallback: () => void;
  restore: () => void;
  reducedMotion: boolean;
  overlayRoot: HTMLElement | null;
  overlayZ: number;
  invalidate: () => void;
}

const Ctx = createContext<GlassContextValue | null>(null);

export function useGlassContext(): GlassContextValue {
  const c = useContext(Ctx);
  if (!c) throw new Error('Glass components must be inside <GlassProvider>');
  return c;
}

/**
 * Public hook: rendering mode, why it fell back, the effective glass setting,
 * reduced-motion flag, live stats, and forceFallback()/restore() for a settings UI.
 */
export function useGlass() {
  const c = useGlassContext();
  return {
    mode: c.mode, fallbackReason: c.fallbackReason, glass: c.glass, reducedMotion: c.reducedMotion,
    forceFallback: c.forceFallback, restore: c.restore,
    stats: () => (window as any).__portalGlass as GlassStats | undefined,
  };
}

function usePrefersReducedMotion(setting: 'auto' | boolean): boolean {
  const [v, setV] = useState(() => (setting === 'auto' ? window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false : setting));
  useEffect(() => {
    if (setting !== 'auto') { setV(setting); return; }
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setV(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [setting]);
  return v;
}

export function GlassProvider(props: GlassProviderProps) {
  const {
    children, backdrop = 'solid', accent = '#FF7A1A', cornerSmoothing = DEFAULT_CORNER_SMOOTHING, base = '#000000', onAccent = '#0A0A0A', squircle: squircleProp = 'auto', reducedMotion: rmSetting = 'auto',
    forceFallback = false, maxDpr = 1.5, light = [-0.55, -0.83], overlayZ = 40, measure = false,
    glass: glassProp = 'auto', perfThresholdMs: thresholdProp = DEFAULT_PERF_THRESHOLD_MS,
    className, style,
  } = props;
  const staticBackdrop = props.animatedBackdrop ? false : props.staticBackdrop ?? true;

  const storeRef = useRef<GlassStore>();
  if (!storeRef.current) storeRef.current = new GlassStore();
  const store = storeRef.current;
  const reducedMotion = usePrefersReducedMotion(rmSetting);

  // Mode has ONE source of truth: resolveMode(support, setting, failure).
  // Support is probed once (cached). A failure is sticky: nothing flips the mode back to
  // webgl2 except a real webglcontextrestored (clears 'lost') or restore() (clears 'perf'
  // and the runtime override). An 'init' failure stays.
  const overrides = useMemo(() => readOverrides(typeof location !== 'undefined' ? location.search : '', typeof window !== 'undefined' ? (window as any) : undefined), []);
  const [runtime, setRuntime] = useState<null | 'off' | 'on'>(null); // window.__portalGlass.forceFallback() / restore()
  const setting: GlassSetting = runtime ?? overrides.glass ?? (forceFallback ? 'off' : glassProp);
  const squircle: SquircleRenderer = overrides.squircle ?? squircleProp;
  useEffect(() => {
    const r = contrastRatio(onAccent, accent);
    if (r < AA_TEXT) console.warn(`[portal-glass] onAccent ${onAccent} on accent ${accent} is ${r.toFixed(2)}:1 (< ${AA_TEXT}:1 WCAG AA)`);
  }, [onAccent, accent]);
  // With glass off we never touch WebGL at all: not even the (cached, released) support probe.
  const isOff = setting === 'off';
  const supported = useMemo(() => (isOff ? true : webgl2Supported()), [isOff]);
  const [threshold, setThreshold] = useState<number>(overrides.perfThresholdMs ?? thresholdProp);
  useEffect(() => { if (overrides.perfThresholdMs === undefined) setThreshold(thresholdProp); }, [thresholdProp, overrides.perfThresholdMs]);
  const [failure, setFailure] = useState<Failure>(null);
  const { mode, reason } = resolveMode({ supported, setting, failure });
  // Bumped after a context restore: new <canvas> elements get fresh contexts.
  const [epoch, setEpoch] = useState(0);
  const restores = useRef(0);
  const canvasesMounted = mode === 'webgl2' || (reason === 'context-lost');

  const forceFallbackFn = useMemo(() => () => setRuntime('off'), []);
  const restoreFn = useMemo(() => () => { setRuntime('on'); setFailure((f) => (f === 'perf' ? null : f)); }, []);

  // Stable debug/test object: window.__portalGlass (counters are cumulative for the page).
  const statsRef = useRef<GlassStats>();
  if (!statsRef.current) {
    statsRef.current = {
      mode, reason, renderer: 'none', frames: 0, rendered: 0, redraws: 0, avgFrameMs: 0, p95FrameMs: 0, avgCpuMs: 0, avgGpuSyncMs: 0,
      panels: 0, overlayPanels: 0, drawnPanels: 0, chunks: 0, idle: true, restores: 0, glass: setting, perfThresholdMs: threshold, perf: null,
      forceFallback: forceFallbackFn, restore: restoreFn, setThreshold: (ms: number) => setThreshold(ms),
    };
  }
  const stats = statsRef.current;
  stats.squircle = effectiveSquircle(squircle); stats.mode = mode; stats.reason = reason; stats.glass = setting; stats.perfThresholdMs = threshold; stats.restores = restores.current;
  if (typeof window !== 'undefined') (window as any).__portalGlass = stats;
  const thresholdRef = useRef(threshold);
  thresholdRef.current = threshold;
  const perfOn = setting === 'auto';
  const perfOnRef = useRef(perfOn);
  perfOnRef.current = perfOn;

  const baseCanvas = useRef<HTMLCanvasElement>(null);
  const overCanvas = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);
  const dirtyRef = useRef(true);
  // The loop installs its scheduler here; until then requests just mark dirty.
  const schedRef = useRef<() => void>(() => {});
  const invalidate = useMemo(() => () => { dirtyRef.current = true; schedRef.current(); }, []);
  const poke = useMemo(() => () => { schedRef.current(); }, []);
  store.onInvalidate = invalidate;
  store.onPoke = poke;

  // live-updated options without restarting the loop
  const opts = useRef({ backdrop, accent, base, reducedMotion, maxDpr, light, measure, staticBackdrop, cornerSmoothing });
  opts.current = { backdrop, accent, base, reducedMotion, maxDpr, light, measure, staticBackdrop, cornerSmoothing };
  // option changes need a frame (and may start/stop the animated backdrop)
  const [lx, ly] = light;
  useEffect(() => { invalidate(); }, [invalidate, accent, base, reducedMotion, maxDpr, lx, ly, measure, staticBackdrop, cornerSmoothing]);

  // wallpaper image loading
  const wall = useRef<{ img: HTMLImageElement | null; size: [number, number] }>({ img: null, size: [1, 1] });
  const wallUrl = typeof backdrop === 'string' ? null : backdrop.image;
  useEffect(() => {
    if (wallUrl === null) { wall.current.img = null; invalidate(); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { wall.current = { img, size: [img.naturalWidth, img.naturalHeight] }; invalidate(); };
    img.src = wallUrl;
  }, [wallUrl, invalidate]);

  useLayoutEffect(() => {
    if (mode !== 'webgl2') {
      Object.assign(stats, { renderer: 'none', panels: store.panels.size, overlayPanels: 0, idle: true, avgFrameMs: 0 });
      return;
    }
    const bc = baseCanvas.current!, oc = overCanvas.current!;
    let r0: GlassRenderer | null = null, r1: GlassRenderer | null = null;
    try {
      r0 = new GlassRenderer(bc, false);
      r1 = new GlassRenderer(oc, true);
    } catch (e) {
      r0?.dispose();
      console.warn('[portal-glass] WebGL2 init failed, using fallback:', e);
      setFailure('init');
      return;
    }
    const R0 = r0, R1 = r1;
    const lost = (ev: Event) => { ev.preventDefault(); console.warn('[portal-glass] WebGL context lost, using fallback until it is restored'); setFailure('lost'); };
    bc.addEventListener('webglcontextlost', lost);
    oc.addEventListener('webglcontextlost', lost);

    const t0 = performance.now();
    let raf = 0, last = t0, lastSig = '', overlayShown = false, continuing = false, alive = true;
    const N = 120;
    const frameMs: number[] = [], cpuMs: number[] = [], gpuMs: number[] = [];
    stats.renderer = R0.rendererName; stats.idle = false;
    // Automatic performance fallback ('auto' only). At startup we render a few frames
    // back to back as a probe; after that only back-to-back frames are sampled.
    const perf = new PerfMonitor({ thresholdMs: thresholdRef.current });
    let probeLeft = perfOnRef.current ? perf.probeFrames + 1 : 0;
    let perfTripped = false;
    const onVisibility = () => { perf.resetWindow(); continuing = false; };
    document.addEventListener('visibilitychange', onVisibility);
    const push = (a: number[], v: number) => { a.push(v); if (a.length > N) a.shift(); };
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

    // CSS animations / transitions on (or around) glass panels move them without
    // React re-rendering; keep the loop running while any is active.
    const cssAnims = new Map<string, Element>();
    const animKey = (ev: AnimationEvent | TransitionEvent) => {
      const el = ev.target as Element;
      let id = (el as any).__pgAnimId as number | undefined;
      if (!id) { id = ++animIds; (el as any).__pgAnimId = id; }
      return `${id}:${'animationName' in ev ? ev.animationName : ev.propertyName}`;
    };
    const touchesGlass = (el: Element) => el.classList?.contains('pg-panel') || !!el.querySelector?.('.pg-panel');
    const animOn = (ev: Event) => {
      const e = ev as AnimationEvent | TransitionEvent;
      const el = e.target as Element;
      if (!touchesGlass(el)) return;
      cssAnims.set(animKey(e), el);
      schedule();
    };
    const animOff = (ev: Event) => { cssAnims.delete(animKey(ev as AnimationEvent | TransitionEvent)); schedule(); };

    const schedule = () => { if (!raf && alive) raf = requestAnimationFrame(tick); };
    schedRef.current = schedule;

    const tick = (now: number) => {
      raf = 0;
      // after an idle gap, step springs by one nominal frame instead of the whole gap
      const dt = continuing ? Math.max(0, (now - last) / 1000) : 1 / 60;
      if (continuing && !document.hidden) {
        const interval = now - last;
        push(frameMs, interval);
        if (perfOnRef.current && !perfTripped) {
          perf.thresholdMs = thresholdRef.current;
          const v = perf.sample(interval);
          stats.perf = { probing: perf.probing, avgMs: +perf.avgMs.toFixed(2), thresholdMs: perf.thresholdMs };
          if (v) {
            perfTripped = true;
            stats.perf = { ...stats.perf, verdict: v };
            console.info(`[portal-glass] glass is too slow on this machine (${v.trigger}: avg ${v.avgMs.toFixed(1)} ms, median ${v.medianMs.toFixed(1)} ms per frame, budget ${perf.thresholdMs} ms); using the plain fallback for this session. Set glass="on" to keep it.`);
            setFailure('perf');
            return;
          }
        }
      }
      last = now;
      const c0 = performance.now();
      const o = opts.current;
      const snap = o.reducedMotion;
      const { layers, moving, sig } = store.collect(dt, snap);
      store.overlayActive = layers[1].length > 0;
      const animatedBg = !o.reducedMotion && !o.staticBackdrop && o.backdrop === 'aurora';
      const sources: SourceGPU[] = [];
      let srcLive = false;
      if (layers[1].length) {
        for (const s of store.sources.values()) {
          const canvas = s.ref?.current ?? s.canvas;
          if (!canvas || !canvas.isConnected) continue;
          if (canvas !== s.canvas) { s.canvas = canvas; s.dirty = true; }
          const r = canvas.getBoundingClientRect();
          if (s.live || s.dirty) srcLive = true;
          sources.push({ canvas, rect: [r.left, r.top, r.width, r.height], alpha: s.alpha, dirty: s.live || s.dirty, key: s.key });
          s.dirty = false;
        }
      }
      const dpr = Math.min(window.devicePixelRatio || 1, o.maxDpr);
      const css: [number, number] = [window.innerWidth, window.innerHeight];
      const fullSig = `${css[0]}x${css[1]}@${dpr}|${sig}`;
      const changed = fullSig !== lastSig || dirtyRef.current;
      if (changed || moving || animatedBg || srcLive) {
        lastSig = fullSig; dirtyRef.current = false;
        const accent = parseColor(o.accent, [1, 0.478, 0.102, 1]) /* #FF7A1A */;
        const basec = parseColor(o.base, [0, 0, 0, 1]);
        const bd: BackdropGPU = {
          mode: typeof o.backdrop === 'string' ? (o.backdrop === 'aurora' ? 'aurora' : 'solid') : 'wallpaper',
          image: wall.current.img, imageSize: wall.current.size,
          accent: [accent[0], accent[1], accent[2]], base: [basec[0], basec[1], basec[2]],
        };
        const time = o.reducedMotion || o.staticBackdrop ? 0 : (now - t0) / 1000;
        R0.cornerSmoothing = R1.cornerSmoothing = o.cornerSmoothing;
        R0.render({ css, dpr, time, backdrop: bd, light: o.light, lower: [], own: layers[0], sources: [] });
        let drawn = R0.lastDraw.panels, chunks = R0.lastDraw.chunks;
        if (layers[1].length) {
          if (!overlayShown) { oc.style.display = ''; overlayShown = true; }
          R1.render({ css, dpr, time, backdrop: bd, light: o.light, lower: layers[0], own: layers[1], sources, lowerCanvas: bc });
          drawn += R1.lastDraw.panels; chunks += R1.lastDraw.chunks;
        } else if (overlayShown) {
          R1.clear(); oc.style.display = 'none'; overlayShown = false;
        }
        if (o.measure) {
          const g0 = performance.now();
          R0.finish(); if (overlayShown) R1.finish();
          push(gpuMs, performance.now() - g0);
        }
        stats.rendered++; stats.redraws = stats.rendered;
        stats.drawnPanels = drawn; stats.chunks = chunks;
      }
      push(cpuMs, performance.now() - c0);
      stats.frames++;
      stats.panels = layers[0].length; stats.overlayPanels = layers[1].length;
      for (const [k, el] of cssAnims) if (!el.isConnected) cssAnims.delete(k);
      // Keep going only while something is actually changing. The animated
      // backdrop is the only source that never settles; with staticBackdrop or
      // reduced motion the loop stops completely when idle.
      if (probeLeft > 0) probeLeft--;
      continuing = moving || animatedBg || srcLive || cssAnims.size > 0 || o.measure || dirtyRef.current || probeLeft > 0;
      stats.idle = !continuing;
      if (continuing) schedule();
      if ((stats.frames & 15) === 0 || !continuing) {
        stats.avgFrameMs = avg(frameMs);
        const sorted = [...frameMs].sort((a, b) => a - b);
        stats.p95FrameMs = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
        stats.avgCpuMs = avg(cpuMs);
        stats.avgGpuSyncMs = avg(gpuMs);
      }
    };

    // Wake-ups: layout/size changes, DOM changes under the glass, scrolling, CSS animations.
    const mo = new MutationObserver(poke);
    // the root covers both the content and the overlay portal root
    if (rootRef.current) mo.observe(rootRef.current, { attributes: true, attributeFilter: ['style', 'class', 'hidden'], childList: true, subtree: true });
    const evOpts = { capture: true, passive: true } as const;
    window.addEventListener('resize', poke);
    document.addEventListener('scroll', poke, evOpts);
    for (const t of ['animationstart', 'transitionrun']) document.addEventListener(t, animOn, evOpts);
    for (const t of ['animationend', 'animationcancel', 'transitionend', 'transitioncancel']) document.addEventListener(t, animOff, evOpts);

    oc.style.display = 'none';
    dirtyRef.current = true;
    schedule();
    return () => {
      alive = false;
      cancelAnimationFrame(raf); raf = 0;
      schedRef.current = () => {};
      mo.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', poke);
      document.removeEventListener('scroll', poke, evOpts);
      for (const t of ['animationstart', 'transitionrun']) document.removeEventListener(t, animOn, evOpts);
      for (const t of ['animationend', 'animationcancel', 'transitionend', 'transitioncancel']) document.removeEventListener(t, animOff, evOpts);
      bc.removeEventListener('webglcontextlost', lost);
      oc.removeEventListener('webglcontextlost', lost);
      R0.dispose(); R1.dispose();
      store.overlayActive = false;
    };
  }, [mode, store, epoch, poke, stats]);

  // While in fallback because the context was lost: keep the (hidden) canvases,
  // keep preventing default on further losses (required to allow a restore),
  // and come back to WebGL2 once every lost context is restored.
  useEffect(() => {
    if (failure !== 'lost') return;
    const cs = [baseCanvas.current, overCanvas.current].filter(Boolean) as HTMLCanvasElement[];
    const isLost = (c: HTMLCanvasElement) => { const g = c.getContext('webgl2'); return !g || g.isContextLost(); };
    const onLost = (ev: Event) => ev.preventDefault();
    const onRestored = () => {
      if (cs.some(isLost)) return;
      restores.current++;
      setEpoch((e) => e + 1); // fresh canvases + fresh renderers
      setFailure(null);
    };
    cs.forEach((c) => { c.addEventListener('webglcontextlost', onLost); c.addEventListener('webglcontextrestored', onRestored); });
    return () => cs.forEach((c) => { c.removeEventListener('webglcontextlost', onLost); c.removeEventListener('webglcontextrestored', onRestored); });
  }, [failure, epoch]);

  const value = useMemo<GlassContextValue>(() => ({ store, mode, fallbackReason: reason, glass: setting, forceFallback: forceFallbackFn, restore: restoreFn, reducedMotion, overlayRoot, overlayZ, invalidate }),
    [store, mode, reason, setting, forceFallbackFn, restoreFn, reducedMotion, overlayRoot, overlayZ, invalidate]);

  const rootStyle: React.CSSProperties = {
    ...style,
    ['--pg-accent' as any]: accent,
    ['--pg-base' as any]: base,
    ['--pg-on-accent' as any]: onAccent,
    ['--pg-overlay-z' as any]: overlayZ,
    ['--corner-smoothing' as any]: cornerSmoothing,
  };
  const hide: React.CSSProperties | undefined = mode === 'webgl2' ? undefined : { display: 'none' };

  return (
    <Ctx.Provider value={value}>
      <CornerSmoothingContext.Provider value={cornerSmoothing}>
      <SquircleRendererContext.Provider value={squircle}>
      <div className={`pg-root ${mode === 'fallback' ? 'pg-mode-fallback' : 'pg-mode-webgl'} ${backdrop === 'aurora' ? 'pg-bd-aurora' : ''} ${reducedMotion ? 'pg-reduced' : ''} ${className ?? ''}`} style={rootStyle} data-glass-mode={mode} data-glass-reason={reason ?? undefined} data-squircle={effectiveSquircle(squircle)} ref={rootRef}>
        {canvasesMounted && <canvas key={`base-${epoch}`} ref={baseCanvas} className="pg-canvas pg-canvas-base" style={hide} aria-hidden="true" />}
        <div className="pg-content">{children}</div>
        {canvasesMounted && <canvas key={`over-${epoch}`} ref={overCanvas} className="pg-canvas pg-canvas-overlay" style={{ zIndex: overlayZ, ...hide }} aria-hidden="true" />}
        <div className="pg-overlay-root" ref={setOverlayRoot} style={{ zIndex: overlayZ + 1 }} />
      </div>
      </SquircleRendererContext.Provider>
      </CornerSmoothingContext.Provider>
    </Ctx.Provider>
  );
}

let animIds = 0;
