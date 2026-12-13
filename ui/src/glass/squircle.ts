// G2 (curvature-continuous) corners for DOM elements: Figma-style smooth-corner
// SVG paths, a hook that applies them, and a small component.
//
// Progressive: where CSS `corner-shape: squircle` is supported the hook just sets
// border-radius + corner-shape (box-shadow follows the shape natively). Otherwise:
//   mode 'clip'  -> clip-path: path(...) on the element (+ optional SVG hairline)
//   mode 'paint' -> the element stays unclipped (so its soft box-shadow survives) and an
//                   absolutely positioned SVG child paints the G2 fill + hairline
// No CSS blur anywhere.
import React, { createContext, forwardRef, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { DEFAULT_CORNER_SMOOTHING, effectiveSmoothing, squircleExponent } from './sdf';

/**
 * Radius tokens (px). Mirrored as CSS custom properties --radius-* on .pg-root
 * (glass.css), with --corner-smoothing set by GlassProvider.
 */
export const RADIUS = { xs: 5, sm: 8, md: 10, lg: 12, xl: 16, '2xl': 18, '3xl': 20, pill: 999 } as const;
export type RadiusToken = keyof typeof RADIUS;

/** Resolve a radius: number, token name ('md'), '--radius-md' or 'var(--radius-md)' (read from CSS on `el`). */
export function resolveRadius(r: number | string, el?: Element | null): number {
  if (typeof r === 'number') return r;
  const name = r.replace(/^var\(\s*/, '').replace(/\s*\)$/, '').replace(/^--radius-/, '');
  if (el && typeof getComputedStyle !== 'undefined') {
    const v = parseFloat(getComputedStyle(el).getPropertyValue(`--radius-${name}`));
    if (Number.isFinite(v)) return v;
  }
  return (RADIUS as Record<string, number>)[name] ?? (parseFloat(r) || 0);
}

/** Shared corner smoothing (set by GlassProvider's cornerSmoothing prop). */
export const CornerSmoothingContext = createContext<number>(DEFAULT_CORNER_SMOOTHING);

/**
 * Which DOM squircle implementation to use. 'auto' (default): CSS corner-shape where supported,
 * else SVG. 'svg': always the SVG/clip-path path (test hook ?forceSvg, or GlassProvider squircle="svg").
 */
export type SquircleRenderer = 'auto' | 'svg';
export const SquircleRendererContext = createContext<SquircleRenderer>('auto');
/** The implementation a given setting resolves to in this browser. */
export const effectiveSquircle = (r: SquircleRenderer): 'native' | 'svg' => (r === 'auto' && supportsCornerShape() ? 'native' : 'svg');

/**
 * Path of the shape CSS draws for `border-radius: R; corner-shape: superellipse(log2 n)`
 * (|x|^n + |y|^n = 1 per corner; squircle = n 4), with CSS radius clamping, grown by `grow` px. Used to give the
 * native path a clip-path, because Chrome (156) hit-tests corner-shape boxes and overflow clips as
 * plain rectangles / circles (Timmy N-08). Polyline, 12 segments per corner.
 */
export function nativeSquirclePath(w: number, h: number, borderRadius: number, grow = 0.5, segs = 12, n = 4): string {
  if (w <= 0 || h <= 0) return '';
  const R = Math.max(0, Math.min(borderRadius, w / 2, h / 2)) + grow;
  const x0 = -grow, y0 = -grow, x1 = w + grow, y1 = h + grow;
  const pts: string[] = [];
  // corner centres (cx, cy) and quadrant signs, clockwise from top-right
  const corners: [number, number, number, number][] = [[x1 - R, y0 + R, 1, -1], [x1 - R, y1 - R, 1, 1], [x0 + R, y1 - R, -1, 1], [x0 + R, y0 + R, -1, -1]];
  corners.forEach(([cx, cy, sx, sy], ci) => {
    for (let i = 0; i <= segs; i++) {
      // top-right corner runs from the top edge (angle 90°) to the right edge (0°), and so on, clockwise
      const t = ((ci % 2 === 0 ? segs - i : i) / segs) * (Math.PI / 2);
      const ex = Math.pow(Math.cos(t), 2 / n), ey = Math.pow(Math.sin(t), 2 / n); // superellipse: cos^(2/n)
      const x = cx + sx * R * ex, y = cy + sy * R * ey;
      pts.push(`${f(x)} ${f(y)}`);
    }
  });
  return `M${pts.join('L')}Z`;
}

/** Outset of the paint-mode clip region beyond the box, so outer box-shadows are not clipped. */
export const PAINT_CLIP_OUTSET = 120;
/**
 * Paint-mode clip (SVG path, evenodd): a big rect around the box (keeps the drop shadow and any
 * overflow) minus the four corner slivers between the box and the G2 shape. So, like native
 * corner-shape, the element's own corners do not take clicks, and the shadow survives.
 */
export function paintClipPath(w: number, h: number, radius: number, smoothing = DEFAULT_CORNER_SMOOTHING, outset = PAINT_CLIP_OUTSET, shape?: string): string {
  const o = outset;
  return `M${-o} ${-o}H${w + o}V${h + o}H${-o}Z` + `M0 0H${w}V${h}H0Z` + (shape ?? squirclePath(w, h, radius, smoothing));
}

interface CornerParams { a: number; b: number; c: number; d: number; p: number; arc: number; R: number }

/**
 * Figma smooth-corner parameters (after Figma's "Desperately seeking squircles" and
 * the MIT figma-squircle construction): a cubic that leaves the straight edge with
 * zero curvature, a circular arc in the middle, and a mirrored cubic back.
 * `preserveSmoothing` keeps the smoothing when the corner has no room (pills).
 */
export function cornerParams(radius: number, smoothing: number, budget: number, preserveSmoothing = true): CornerParams {
  const R = Math.max(0, Math.min(radius, budget));
  let s = Math.min(Math.max(smoothing, 0), 1);
  let p = (1 + s) * R;
  if (!preserveSmoothing) {
    s = Math.max(0, Math.min(s, budget / Math.max(R, 1e-6) - 1));
    p = Math.min(p, budget);
  }
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const arcMeasure = 90 * (1 - s);
  const arc = Math.sin(rad(arcMeasure / 2)) * R * Math.SQRT2;
  const angleAlpha = (90 - arcMeasure) / 2;
  const p3ToP4 = R * Math.tan(rad(angleAlpha / 2));
  const angleBeta = 45 * s;
  const c = p3ToP4 * Math.cos(rad(angleBeta));
  const d = c * Math.tan(rad(angleBeta));
  // Figma uses b = (p - arc - c - d) / 3, a = 2b. That leaves the cubic -> arc hand-over only
  // G1: a 30-57% curvature step depending on smoothing (0.1.2 limitation, Timmy N-11).
  // 0.1.3: pick b so the cubic's end curvature equals the arc's, k(1) = (2/3)·b·d / |(c,d)|^3 = 1/R,
  // and give the rest of the edge run to a. P0, P1, P2 stay on the edge line, so k(0) = 0 still:
  // the corner is G2 at both joins. (s = 0: c = d = 0, plain circle, nothing to match.)
  let b = (p - arc - c - d) / 3;
  if (d > 1e-9 && R > 0) b = Math.min(b, (1.5 * Math.hypot(c, d) ** 3) / (R * d));
  let a = p - arc - c - d - b;
  if (preserveSmoothing && p > budget) {
    const maxDist = budget - d - arc - c;
    const minA = maxDist / 6;
    b = Math.min(b, maxDist - minA);
    a = maxDist - b;
    p = Math.min(p, budget);
  }
  return { a, b, c, d, p, arc, R };
}

const f = (n: number) => (Math.abs(n) < 1e-9 ? "0" : +n.toFixed(4) + "");

/**
 * SVG path for a w x h box with Figma-style smooth (G2) corners.
 * smoothing 0 = plain circular corners; 0.6 = Figma 60% / iOS. Optional offset (x, y).
 */
export function squirclePath(w: number, h: number, radius: number, smoothing = DEFAULT_CORNER_SMOOTHING, x = 0, y = 0): string {
  w = Math.max(0, w); h = Math.max(0, h);
  if (w === 0 || h === 0) return '';
  const budget = Math.min(w, h) / 2;
  if (radius <= 0) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
  // 0.1.3: no preserveSmoothing: smoothing shrinks when there is no room (pills = stadiums), matching
  // the shader and the native path (effectiveSmoothing)
  const { a, b, c, d, p, arc, R } = cornerParams(radius, smoothing, budget, false);
  const abc = a + b + c, bc = b + c, ab = a + b;
  return [
    `M${f(x + w - p)} ${f(y)}`,
    `c${f(a)} 0 ${f(ab)} 0 ${f(abc)} ${f(d)}`,
    `a${f(R)} ${f(R)} 0 0 1 ${f(arc)} ${f(arc)}`,
    `c${f(d)} ${f(c)} ${f(d)} ${f(bc)} ${f(d)} ${f(abc)}`,
    `L${f(x + w)} ${f(y + h - p)}`,
    `c0 ${f(a)} 0 ${f(ab)} ${f(-d)} ${f(abc)}`,
    `a${f(R)} ${f(R)} 0 0 1 ${f(-arc)} ${f(arc)}`,
    `c${f(-c)} ${f(d)} ${f(-bc)} ${f(d)} ${f(-abc)} ${f(d)}`,
    `L${f(x + p)} ${f(y + h)}`,
    `c${f(-a)} 0 ${f(-ab)} 0 ${f(-abc)} ${f(-d)}`,
    `a${f(R)} ${f(R)} 0 0 1 ${f(-arc)} ${f(-arc)}`,
    `c${f(-d)} ${f(-c)} ${f(-d)} ${f(-bc)} ${f(-d)} ${f(-abc)}`,
    `L${f(x)} ${f(y + p)}`,
    `c0 ${f(-a)} 0 ${f(-ab)} ${f(d)} ${f(-abc)}`,
    `a${f(R)} ${f(R)} 0 0 1 ${f(arc)} ${f(-arc)}`,
    `c${f(c)} ${f(-d)} ${f(bc)} ${f(-d)} ${f(abc)} ${f(-d)}`,
    'Z',
  ].join('');
}

let cornerShapeCache: boolean | null = null;
/** True when the browser supports CSS `corner-shape: squircle`. */
export function supportsCornerShape(): boolean {
  if (cornerShapeCache === null) {
    try { cornerShapeCache = typeof CSS !== 'undefined' && !!CSS.supports?.('corner-shape', 'squircle'); } catch { cornerShapeCache = false; }
  }
  return cornerShapeCache;
}
/** Test hook. */
export function _setCornerShapeSupport(v: boolean | null) { cornerShapeCache = v; }

/** border-radius for the native path: the same corner extent as the shader, r·(1+s). */
export const cornerShapeRadius = (radius: number, smoothing: number) => radius * (1 + smoothing);

let superellipseCache: boolean | null = null;
const supportsSuperellipse = () => {
  if (superellipseCache === null) {
    try { superellipseCache = typeof CSS !== 'undefined' && !!CSS.supports?.('corner-shape', 'superellipse(1.5)'); } catch { superellipseCache = false; }
  }
  return superellipseCache;
};
/**
 * CSS corner-shape value for a smoothing: superellipse(K) with 2^K = the shader exponent 2 + 2.5s
 * (K = 1.81 at s = 0.6), so native corners match the WebGL shape. 'round' at s = 0 (pills);
 * the 'squircle' keyword (K = 2) where superellipse() is not parsed.
 */
export function cornerShapeValue(s: number): string {
  if (s <= 1e-3) return 'round';
  return supportsSuperellipse() ? `superellipse(${+Math.log2(squircleExponent(s)).toFixed(3)})` : 'squircle';
}
/** Exponent CSS actually draws for cornerShapeValue(s). */
const nativeExponent = (s: number) => (s <= 1e-3 ? 2 : supportsSuperellipse() ? squircleExponent(s) : 4);

// One shared ResizeObserver for every squircle element (shape and focus-ring callbacks per element).
const sizeCallbacks = new WeakMap<Element, Set<() => void>>();
let ro: ResizeObserver | null = null;
function observeSize(el: Element, cb: () => void) {
  let set = sizeCallbacks.get(el);
  if (!set) { set = new Set(); sizeCallbacks.set(el, set); }
  set.add(cb);
  if (!ro && typeof ResizeObserver !== 'undefined') ro = new ResizeObserver((es) => { for (const e of es) sizeCallbacks.get(e.target)?.forEach((f) => f()); });
  ro?.observe(el);
  return () => { set!.delete(cb); if (!set!.size) { ro?.unobserve(el); sizeCallbacks.delete(el); } };
}
const observeRing = observeSize;

export interface SquircleOptions {
  /** Corner radius: px (circular-equivalent; smoothing extends the curve along the edge) or a token ('md', '--radius-md'). */
  radius: number | string;
  /** 0..1, default from GlassProvider (cornerSmoothing) or 0.6. */
  smoothing?: number;
  /** 'clip' (default): clip-path the element. 'paint': draw fill/border in an SVG child, keep box-shadow. */
  mode?: 'clip' | 'paint';
  /** SVG fill colour (paint mode; also usable in clip mode for an inner fill). */
  fill?: string;
  /** Hairline border following the G2 path, e.g. '1px rgba(255,255,255,.1)'. A top highlight can be added with `highlight`. */
  border?: string;
  /** Top-edge highlight colour for the border stroke (gradient top -> border colour). */
  highlight?: string;
  /** Turn it off without unmounting (e.g. glass draws the shape in WebGL mode). */
  enabled?: boolean;
  /**
   * Keyboard focus ring that follows the G2 shape, identical on the native and SVG paths (0.1.4, N-12).
   * Shown while a descendant (or the element) matches :focus-visible; text inputs always do when
   * focused. Colour/width: --pg-focus-ring / --pg-focus-ring-width (default accent, 2px).
   */
  focusRing?: boolean;
}

/** Ring stroke width the SVG path is inset by (CSS --pg-focus-ring-width defaults to the same). */
export const FOCUS_RING_WIDTH = 2;

/** Pure: the native corner geometry for a box (border-radius, corner-shape value, exponent). */
export function nativeCorner(w: number, h: number, radius: number, smoothing: number): { br: number; shape: string; n: number } {
  const s = effectiveSmoothing(radius, Math.min(w, h) / 2, smoothing);
  return { br: Math.min(cornerShapeRadius(radius, s), Math.min(w, h) / 2), shape: cornerShapeValue(s), n: nativeExponent(s) };
}

/**
 * A focus-ring layer that follows the element's G2 shape (0.1.4, N-12). Works the same whichever path
 * draws the element (native corner-shape, SVG, or the WebGL shader for glass panels):
 *   native -> <span class="pg-sq-ring"> with the same border-radius + corner-shape and an inset box-shadow
 *   svg    -> <svg class="pg-sq-ring"> with a stroked squirclePath inset by half the ring width
 * Visibility is pure CSS (glass.css): [data-pg-focus-ring]:has(:focus-visible) > .pg-sq-ring.
 */
export function useFocusRing(ref: React.RefObject<HTMLElement | null>, opts: { radius: number | string; smoothing?: number; enabled?: boolean }) {
  const ctxSmoothing = useContext(CornerSmoothingContext);
  const renderer = useContext(SquircleRendererContext);
  const { radius: radiusOpt, smoothing = ctxSmoothing, enabled = true } = opts;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const radius = resolveRadius(radiusOpt, el);
    const impl = effectiveSquircle(renderer);
    const prevPos = el.style.position;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.setAttribute('data-pg-focus-ring', impl);
    let ring: HTMLElement | SVGSVGElement, path: SVGPathElement | null = null;
    if (impl === 'native') {
      ring = document.createElement('span');
    } else {
      ring = document.createElementNS(SVGNS, 'svg');
      path = document.createElementNS(SVGNS, 'path');
      ring.appendChild(path);
    }
    ring.setAttribute('class', 'pg-sq-ring');
    ring.setAttribute('aria-hidden', 'true');
    el.appendChild(ring);
    const update = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!w || !h) return;
      if (impl === 'native') {
        const c = nativeCorner(w, h, radius, smoothing);
        (ring as HTMLElement).style.borderRadius = `${c.br}px`;
        (ring as HTMLElement).style.setProperty('corner-shape', c.shape);
      } else {
        const i = FOCUS_RING_WIDTH / 2;
        ring.setAttribute('width', String(w)); ring.setAttribute('height', String(h));
        ring.setAttribute('viewBox', `0 0 ${w} ${h}`);
        path!.setAttribute('d', squirclePath(w - FOCUS_RING_WIDTH, h - FOCUS_RING_WIDTH, Math.max(0, radius - i), smoothing, i, i));
      }
    };
    update();
    const unobserve = observeRing(el, update);
    return () => { unobserve(); ring.remove(); el.removeAttribute('data-pg-focus-ring'); el.style.position = prevPos; };
  }, [ref, radiusOpt, smoothing, enabled, renderer]);
}

let gradId = 0;
const SVGNS = 'http://www.w3.org/2000/svg';

function parseBorder(border?: string): { width: number; color: string } | null {
  if (!border) return null;
  const m = /^\s*([\d.]+)px\s+(.+)$/.exec(border);
  return m ? { width: parseFloat(m[1]), color: m[2].trim() } : { width: 1, color: border };
}

/**
 * Apply G2 corners to an element. Uses CSS corner-shape when available, else
 * clip-path: path(...) or an SVG paint layer, kept in sync with a ResizeObserver.
 */
export function useSquircle(ref: React.RefObject<HTMLElement | null>, opts: SquircleOptions) {
  const ctxSmoothing = useContext(CornerSmoothingContext);
  const renderer = useContext(SquircleRendererContext);
  const { radius: radiusOpt, smoothing = ctxSmoothing, mode = 'clip', fill, border, highlight, enabled = true, focusRing = false } = opts;
  useFocusRing(ref, { radius: radiusOpt, smoothing, enabled: enabled && focusRing });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const bd = parseBorder(border);
    const radius = resolveRadius(radiusOpt, el);
    el.dataset.squircle = effectiveSquircle(renderer);
    if (effectiveSquircle(renderer) === 'native') {
      // Native G2: the shape, background and every box-shadow (incl. class-based ones) follow corner-shape,
      // and so does hit-testing of the element's own box.
      const prev = { br: el.style.borderRadius, cs: el.style.getPropertyValue('corner-shape'), bg: el.style.background, sh: el.style.boxShadow, clip: el.style.clipPath };
      const computedShadow = getComputedStyle(el).boxShadow;
      const applyShape = (w: number, h: number) => {
        const c = nativeCorner(w, h, radius, smoothing);
        el.style.borderRadius = `${c.br}px`;
        el.style.setProperty('corner-shape', c.shape);
        return c;
      };
      applyShape(el.offsetWidth || 1e6, el.offsetHeight || 1e6);
      if (fill) el.style.background = fill;
      if (bd) el.style.boxShadow = [`inset 0 0 0 ${bd.width}px ${bd.color}`, highlight ? `inset 0 1px 0 ${highlight}` : '', computedShadow !== 'none' ? computedShadow : ''].filter(Boolean).join(', ');
      // N-08: Chrome paints corner-shape but hit-tests the box (and overflow clips) as a rectangle or a
      // circle, so a rectangular child <input> took clicks in the sharp corner. Clip to the same
      // superellipse (grown 0.5px so the native edge/hairline is never shaved), exactly like the SVG path:
      // clip mode clips the element + children; paint mode only removes the corner slivers (shadow kept).
      const update = () => {
        const w = el.offsetWidth, h = el.offsetHeight;
        if (!w || !h) return;
        const { br, n } = applyShape(w, h);
        const shape = nativeSquirclePath(w, h, br, 0.5, 12, n);
        el.style.clipPath = mode === 'clip' ? `path('${shape}')` : `path(evenodd, '${paintClipPath(w, h, radius, smoothing, PAINT_CLIP_OUTSET, shape)}')`;
      };
      update();
      const unobserve = observeSize(el, update);
      return () => {
        unobserve();
        el.style.borderRadius = prev.br; el.style.setProperty('corner-shape', prev.cs); el.style.background = prev.bg; el.style.boxShadow = prev.sh; el.style.clipPath = prev.clip;
        delete el.dataset.squircle;
      };
    }
    // SVG layer for fill / hairline (paint mode, or a border in clip mode)
    let svg: SVGSVGElement | null = null, fillPath: SVGPathElement | null = null, strokePath: SVGPathElement | null = null;
    const prevPos = el.style.position, prevIso = el.style.isolation, prevClip = el.style.clipPath;
    if (fill || bd) {
      svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'pg-sq-layer');
      svg.setAttribute('aria-hidden', 'true');
      if (fill) { fillPath = document.createElementNS(SVGNS, 'path'); fillPath.setAttribute('fill', fill); svg.appendChild(fillPath); }
      if (bd) {
        strokePath = document.createElementNS(SVGNS, 'path');
        strokePath.setAttribute('fill', 'none');
        strokePath.setAttribute('stroke-width', String(bd.width));
        if (highlight) {
          const id = `pg-sq-g${++gradId}`;
          const defs = document.createElementNS(SVGNS, 'defs');
          defs.innerHTML = `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${highlight}"/><stop offset="0.35" stop-color="${bd.color}"/><stop offset="1" stop-color="${bd.color}"/></linearGradient>`;
          svg.appendChild(defs);
          strokePath.setAttribute('stroke', `url(#${id})`);
        } else strokePath.setAttribute('stroke', bd.color);
        svg.appendChild(strokePath);
      }
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.style.isolation = 'isolate';
      el.appendChild(svg);
    }
    if (mode === 'paint') el.classList.add('pg-sq-painted');
    const update = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!w || !h) return;
      const d = squirclePath(w, h, radius, smoothing);
      // clip: shape clips the element and its children. paint: evenodd clip that only removes the corner
      // slivers (own corners not clickable, like native), keeping the drop shadow outside the box.
      el.style.clipPath = mode === 'clip' ? `path('${d}')` : `path(evenodd, '${paintClipPath(w, h, radius, smoothing)}')`;
      if (svg) {
        svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h));
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        fillPath?.setAttribute('d', d);
        if (strokePath && bd) { const i = bd.width / 2; strokePath.setAttribute('d', squirclePath(w - bd.width, h - bd.width, Math.max(0, radius - i), smoothing, i, i)); }
      }
    };
    update();
    const unobserve = observeSize(el, update);
    return () => {
      unobserve();
      svg?.remove();
      el.classList.remove('pg-sq-painted');
      el.style.clipPath = prevClip; el.style.position = prevPos; el.style.isolation = prevIso;
      delete el.dataset.squircle;
    };
  }, [ref, radiusOpt, smoothing, mode, fill, border, highlight, enabled, renderer]);
}

export interface SquircleProps extends Omit<React.AllHTMLAttributes<HTMLElement>, 'as'> {
  as?: keyof JSX.IntrinsicElements;
  radius: number | string;
  smoothing?: number;
  mode?: 'clip' | 'paint';
  fill?: string;
  border?: string;
  highlight?: string;
  /** G2 focus ring while a descendant is :focus-visible (wrap an <input> in <Squircle focusRing>). */
  focusRing?: boolean;
}

/** Any element with G2 corners: <Squircle as="button" radius={10} border="1px rgba(255,255,255,.12)">. */
export const Squircle = forwardRef<HTMLElement, SquircleProps>(function Squircle({ as = 'div', radius, smoothing, mode, fill, border, highlight, focusRing, children, ...rest }, fwd) {
  const ref = useRef<HTMLElement | null>(null);
  const setRef = useCallback((el: HTMLElement | null) => {
    ref.current = el;
    if (typeof fwd === 'function') fwd(el); else if (fwd) (fwd as React.MutableRefObject<HTMLElement | null>).current = el;
  }, [fwd]);
  useSquircle(ref, { radius, smoothing, mode, fill, border, highlight, focusRing });
  return React.createElement(as, { ...rest, ref: setRef }, children);
});
