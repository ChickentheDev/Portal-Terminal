// G2 (squircle) corners for every plain DOM element that opts into the CORNERS rule in
// portal-ui.css (Brad). One controller, built only from the canonical glass/squircle.ts helpers, so
// it draws exactly what useSquircle(mode: 'clip') draws and follows the same renderer switch:
//   * selector list: the stylesheet rule marked `--pt-sq-rule: 1`;
//   * 'native' (CSS corner-shape): border-radius = cornerShapeRadius, corner-shape = cornerShapeValue,
//     plus a clip-path of nativeSquirclePath so hit-testing/overflow follow the shape (Chrome N-08);
//   * 'svg' (WebKit, or ?forceSvg / GlassProvider squircle="svg"): clip-path path(squirclePath);
//   * pills use the shared rule: effectiveSmoothing(radius, half-size, smoothing) -> 0 for a stadium.
// Elements with unequal corners (the chat-bubble tail) stay circular.
import { useContext, useEffect } from 'react';
import {
  CornerSmoothingContext, SquircleRendererContext, cornerShapeValue, effectiveSmoothing, effectiveSquircle,
  nativeSquirclePath, squirclePath,
} from '../glass';
import { cornerShapeRadius } from '../glass/squircle';
import { squircleExponent } from '../glass/sdf';

function selectorFromCss(): string {
  const sel: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      if (r instanceof CSSStyleRule && r.style.getPropertyValue('--pt-sq-rule').trim() === '1') sel.push(r.selectorText);
    }
  }
  return sel.join(',');
}

export function SquircleDom() {
  const smoothing = useContext(CornerSmoothingContext);
  const renderer = useContext(SquircleRendererContext);
  useEffect(() => {
    const selector = selectorFromCss();
    if (!selector) return;
    const native = effectiveSquircle(renderer) === 'native';
    const base = new WeakMap<Element, number>();
    const ros = new Map<Element, ResizeObserver>();
    const radiusOf = (el: HTMLElement): number | null => {
      const cached = base.get(el);
      if (cached !== undefined) return cached || null;
      const cs = getComputedStyle(el);
      const rs = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
      const ok = rs.every((v) => v === rs[0]) && rs[0].endsWith('px');
      const r = ok ? parseFloat(rs[0]) : 0;
      base.set(el, r);
      return r || null;
    };
    const fit = (el: HTMLElement, r: number) => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (w < 2 || h < 2) return;
      const half = Math.min(w, h) / 2;
      const s = effectiveSmoothing(r, half, smoothing); // shared pill rule: 0 when the radius fills the box
      if (native) {
        const br = Math.min(cornerShapeRadius(r, s), half);
        el.style.borderRadius = `${br}px`;
        el.style.setProperty('corner-shape', cornerShapeValue(s));
        const n = s <= 1e-3 ? 2 : cornerShapeValue(s).startsWith('superellipse') ? squircleExponent(s) : 4;
        el.style.clipPath = `path('${nativeSquirclePath(w, h, br, 0.5, 12, n)}')`;
      } else {
        el.style.clipPath = `path('${squirclePath(w, h, Math.min(r, half), s)}')`;
      }
    };
    const apply = (el: HTMLElement) => {
      const r = radiusOf(el);
      if (!r || ros.has(el)) return;
      const ro = new ResizeObserver(() => fit(el, r));
      ro.observe(el); ros.set(el, ro); fit(el, r);
    };
    const sweep = (root: ParentNode) => {
      if (root instanceof HTMLElement && root.matches(selector)) apply(root);
      root.querySelectorAll<HTMLElement>(selector).forEach(apply);
    };
    sweep(document.body);
    let raf = 0; const pending = new Set<Node>();
    const mo = new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach((n) => { if (n instanceof HTMLElement) pending.add(n); });
      if (pending.size && !raf) raf = requestAnimationFrame(() => { raf = 0; pending.forEach((n) => { if (n.isConnected) sweep(n as HTMLElement); }); pending.clear(); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo.disconnect(); cancelAnimationFrame(raf); ros.forEach((ro) => ro.disconnect());
      document.querySelectorAll<HTMLElement>(selector).forEach((el) => { el.style.removeProperty('corner-shape'); el.style.clipPath = ''; el.style.borderRadius = ''; });
    };
  }, [smoothing, renderer]);
  return null;
}
