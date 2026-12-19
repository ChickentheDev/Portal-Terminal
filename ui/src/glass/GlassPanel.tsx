import React, { forwardRef, useCallback, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useGlassContext } from './GlassProvider';
import { parseColor } from './spring';
import { useFocusRing, useSquircle } from './squircle';
import type { PanelConfig, PanelRec } from './store';

export interface GlassPanelProps extends Omit<React.HTMLAttributes<HTMLElement>, 'color'> {
  /** Element to render. Default 'div'. */
  as?: keyof JSX.IntrinsicElements;
  /** Corner radius in css px (SDF rounded rect). */
  radius?: number;
  /** Tint color; alpha = how strongly the glass is tinted, e.g. 'rgba(12,16,22,0.4)'. */
  tint?: string;
  /** Refraction strength multiplier (1 = 19px of bend at the rim). */
  strength?: number;
  /** Width of the refracting rim (lens bezel) in px. Defaults from radius. */
  bezel?: number;
  /** Chromatic dispersion at the rim, 0..1. */
  chroma?: number;
  /** Frost as a scene mip level, 0 = crystal clear. Not a blur filter. */
  frost?: number;
  /** Metaball merge radius in px with other panels of the same group. */
  merge?: number;
  /** Panels sharing a group smooth-union into one liquid shape. */
  group?: string;
  /** 0 = base layer (refracts the backdrop), 1 = overlay (refracts base glass + registered sources). */
  layer?: 0 | 1;
  /** Draw order; higher is in front. */
  order?: number;
  /** Springy hover / press. */
  interactive?: boolean;
  /** 0..1, fades the glass (use for enter/exit animations). */
  opacity?: number;
  /** Strength of the thin neutral edge hairline, 0..1. Default 0.7 (Sam, 2026-12-19: at 0 the
   *  edge vanished on the black brand surface). Still uniform, no directional glint. */
  specular?: number;
  /** Drop shadow strength 0..1. */
  shadow?: number;
  /** Hide the glass without unmounting. */
  hidden?: boolean;
  /**
   * G2 keyboard focus ring while a text field inside is focused (e.g. a composer around a <textarea>).
   * Follows the panel's shape in WebGL and fallback mode, on the native and SVG paths (0.1.4).
   */
  focusRing?: boolean;
}

export const GlassPanel = forwardRef<HTMLElement, GlassPanelProps>(function GlassPanel(props, fwdRef) {
  const {
    as = 'div', radius = 16, tint = 'rgba(14,18,24,0.36)', strength = 1, bezel, chroma = 0.32, frost = 0.35,
    merge = 0, group, layer = 0, order = 0, interactive = false, opacity = 1, specular = 0.7, shadow = 0.35, hidden = false, focusRing = false,
    className, style, children, onPointerEnter, onPointerLeave, onPointerDown, onPointerUp, onPointerCancel, ...rest
  } = props;
  const ctx = useGlassContext();
  const recRef = useRef<PanelRec | null>(null);
  const elRef = useRef<HTMLElement | null>(null);

  const tintRGBA = parseColor(tint, [0.06, 0.07, 0.09, 0.36]);
  const cfg: PanelConfig = {
    radius, tint: tintRGBA, refraction: 19 * strength, bezel: (bezel ?? Math.min(34, Math.max(9, radius * 1.3 + 7))) * 1.15,
    chroma, frost, merge, group, layer, order, interactive, opacity, specular, shadow, hidden,
  };
  if (recRef.current) recRef.current.cfg = cfg;

  useLayoutEffect(() => {
    const rec = ctx.store.addPanel(cfg);
    recRef.current = rec;
    rec.el = elRef.current;
    if (rec.el) ctx.store.observe(rec.el);
    return () => { ctx.store.removePanel(rec.id); recRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.store]);
  // Props (tint, opacity, frost...) may have changed: render once more. Cheap: one rAF, coalesced.
  useLayoutEffect(() => { ctx.invalidate(); });
  const store = ctx.store;
  const setRef = useCallback((el: HTMLElement | null) => {
    const prev = elRef.current;
    if (prev && prev !== el) store.unobserve(prev);
    elRef.current = el;
    if (el && recRef.current) store.observe(el);
    if (recRef.current) recRef.current.el = el;
    if (typeof fwdRef === 'function') fwdRef(el);
    else if (fwdRef) (fwdRef as React.MutableRefObject<HTMLElement | null>).current = el;
  }, [fwdRef, store]);

  const spring = (k: 'lift' | 'press', v: number) => { const r = recRef.current; if (r && interactive) { r[k].target = v; ctx.invalidate(); } };
  const handlers = {
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => { spring('lift', 1); onPointerEnter?.(e); },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { spring('lift', 0); spring('press', 0); onPointerLeave?.(e); },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { spring('press', 1); onPointerDown?.(e); },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => { spring('press', 0); onPointerUp?.(e); },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => { spring('press', 0); onPointerCancel?.(e); },
  };

  const fallback = ctx.mode === 'fallback';
  // Fallback tint: light tints stay light (chips, highlights), dark tints get denser so text stays readable.
  const lum = 0.2126 * tintRGBA[0] + 0.7152 * tintRGBA[1] + 0.0722 * tintRGBA[2];
  const fbAlpha = lum > 0.5 ? Math.min(0.95, tintRGBA[3] * 1.5) : Math.min(0.9, 0.42 + tintRGBA[3]);
  const elStyle: React.CSSProperties = {
    borderRadius: radius,
    ...(layer >= 1 ? { zIndex: ctx.overlayZ + 1 } : null),
    ...(fallback ? {
      ['--pg-fb-tint' as any]: `rgba(${Math.round(tintRGBA[0] * 255)},${Math.round(tintRGBA[1] * 255)},${Math.round(tintRGBA[2] * 255)},${fbAlpha.toFixed(3)})`,
      opacity: hidden ? 0 : opacity,
    } : null),
    ...style,
  };
  // Fallback: G2 corners in the DOM (WebGL mode draws the G2 shape in the shader).
  useFocusRing(elRef, { radius, enabled: focusRing });
  useSquircle(elRef, {
    radius, mode: 'paint', enabled: fallback,
    fill: (elStyle as any)['--pg-fb-tint'],
    border: '1px rgba(255,255,255,0.18)', // uniform neutral hairline, no top gloss
  });
  const cls = ['pg-panel', fallback ? 'pg-fallback' : '', interactive ? 'pg-interactive' : '', className ?? ''].filter(Boolean).join(' ');
  const el = React.createElement(as, { ...rest, ...handlers, ref: setRef, className: cls, style: elStyle, 'data-glass': layer >= 1 ? 'overlay' : 'base',
    // declared tint (WebGL draws it in the shader); lets QA/verify compute text contrast on glass
    'data-glass-tint': `rgba(${Math.round(tintRGBA[0] * 255)},${Math.round(tintRGBA[1] * 255)},${Math.round(tintRGBA[2] * 255)},${+tintRGBA[3].toFixed(3)})` }, children);
  if (layer >= 1 && ctx.overlayRoot) return createPortal(el, ctx.overlayRoot);
  return el;
});
