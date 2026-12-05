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
import { DEFAULT_CORNER_SMOOTHING } from './sdf';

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
  let b = (p - arc - c - d) / 3;
  let a = 2 * b;
  if (preserveSmoothing && p > budget) {
    const maxDist = budget - d - arc - c;
    const minA = maxDist / 6;
    b = Math.min(b, maxDist - minA);
    a = maxDist - b;
    p = Math.min(p, budget);
  }
  return { a, b, c, d, p, arc, R };
}

const f = (n: number) => (Math.abs(n) < 1e-9 ? '0' : +n.toFixed(3) + '');

/**
 * SVG path for a w x h box with Figma-style smooth (G2) corners.
 * smoothing 0 = plain circular corners; 0.6 = Figma 60% / iOS. Optional offset (x, y).
 */
export function squirclePath(w: number, h: number, radius: number, smoothing = DEFAULT_CORNER_SMOOTHING, x = 0, y = 0): string {
  w = Math.max(0, w); h = Math.max(0, h);
  if (w === 0 || h === 0) return '';
  const budget = Math.min(w, h) / 2;
  if (radius <= 0) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
  const { a, b, c, d, p, arc, R } = cornerParams(radius, smoothing, budget);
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

/** border-radius that gives corner-shape: squircle (superellipse n=4) about the same corner depth as Figma smoothing. */
export const cornerShapeRadius = (radius: number, smoothing: number) => radius * (1 + smoothing);

// One shared ResizeObserver for every squircle element.
const sizeCallbacks = new WeakMap<Element, () => void>();
let ro: ResizeObserver | null = null;
function observeSize(el: Element, cb: () => void) {
  sizeCallbacks.set(el, cb);
  if (!ro && typeof ResizeObserver !== 'undefined') ro = new ResizeObserver((es) => { for (const e of es) sizeCallbacks.get(e.target)?.(); });
  ro?.observe(el);
  return () => { ro?.unobserve(el); sizeCallbacks.delete(el); };
}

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
  const { radius: radiusOpt, smoothing = ctxSmoothing, mode = 'clip', fill, border, highlight, enabled = true } = opts;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const bd = parseBorder(border);
    const radius = resolveRadius(radiusOpt, el);
    if (supportsCornerShape()) {
      // Native G2: the shape, background and every box-shadow (incl. class-based ones) follow corner-shape.
      const prev = { br: el.style.borderRadius, cs: el.style.getPropertyValue('corner-shape'), bg: el.style.background, sh: el.style.boxShadow };
      const computedShadow = getComputedStyle(el).boxShadow;
      el.style.borderRadius = `${cornerShapeRadius(radius, smoothing)}px`;
      el.style.setProperty('corner-shape', 'squircle');
      if (fill) el.style.background = fill;
      if (bd) el.style.boxShadow = [`inset 0 0 0 ${bd.width}px ${bd.color}`, highlight ? `inset 0 1px 0 ${highlight}` : '', computedShadow !== 'none' ? computedShadow : ''].filter(Boolean).join(', ');
      return () => { el.style.borderRadius = prev.br; el.style.setProperty('corner-shape', prev.cs); el.style.background = prev.bg; el.style.boxShadow = prev.sh; };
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
      if (mode === 'clip') el.style.clipPath = `path('${d}')`;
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
    };
  }, [ref, radiusOpt, smoothing, mode, fill, border, highlight, enabled]);
}

export interface SquircleProps extends Omit<React.AllHTMLAttributes<HTMLElement>, 'as'> {
  as?: keyof JSX.IntrinsicElements;
  radius: number | string;
  smoothing?: number;
  mode?: 'clip' | 'paint';
  fill?: string;
  border?: string;
  highlight?: string;
}

/** Any element with G2 corners: <Squircle as="button" radius={10} border="1px rgba(255,255,255,.12)">. */
export const Squircle = forwardRef<HTMLElement, SquircleProps>(function Squircle({ as = 'div', radius, smoothing, mode, fill, border, highlight, children, ...rest }, fwd) {
  const ref = useRef<HTMLElement | null>(null);
  const setRef = useCallback((el: HTMLElement | null) => {
    ref.current = el;
    if (typeof fwd === 'function') fwd(el); else if (fwd) (fwd as React.MutableRefObject<HTMLElement | null>).current = el;
  }, [fwd]);
  useSquircle(ref, { radius, smoothing, mode, fill, border, highlight });
  return React.createElement(as, { ...rest, ref: setRef }, children);
});
