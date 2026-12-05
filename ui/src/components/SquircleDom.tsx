// G2 (squircle) corners for every plain DOM element that opts into the CORNERS rule in
// portal-ui.css (Brad). One controller, no per-element wrappers:
//   * reads the selector list from the stylesheet rule marked `--pt-sq-rule: 1`;
//   * supportsCornerShape()  -> corner-shape: squircle + border-radius = r * (1 + smoothing);
//   * otherwise (WebKit)     -> clip-path: path(squirclePath(w, h, r, smoothing)) kept in sync by a ResizeObserver.
// Elements with unequal corners (chat bubble tail) and pills/circles are left circular.
import { useContext, useEffect } from 'react';
import { CornerSmoothingContext, squirclePath, supportsCornerShape } from '../glass';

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
  useEffect(() => {
    const selector = selectorFromCss();
    if (!selector) return;
    const shape = supportsCornerShape();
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
    const apply = (el: HTMLElement) => {
      const r = radiusOf(el);
      if (!r) return;
      const w = el.offsetWidth, h = el.offsetHeight;
      if (w && h && r >= Math.min(w, h) / 2 - 0.5) return; // pill / circle: nothing to smooth
      if (shape) {
        el.style.setProperty('corner-shape', 'squircle');
        el.style.borderRadius = `${r * (1 + smoothing)}px`;
      } else if (!ros.has(el)) {
        const fit = () => {
          const ww = el.offsetWidth, hh = el.offsetHeight;
          if (ww > 1 && hh > 1 && r < Math.min(ww, hh) / 2 - 0.5) el.style.clipPath = `path('${squirclePath(ww, hh, r, smoothing)}')`;
          else el.style.clipPath = '';
        };
        const ro = new ResizeObserver(fit); ro.observe(el); ros.set(el, ro); fit();
      }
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
      document.querySelectorAll<HTMLElement>(selector).forEach((el) => { el.style.removeProperty('corner-shape'); el.style.clipPath = ''; if (shape) el.style.borderRadius = ''; });
    };
  }, [smoothing]);
  return null;
}
