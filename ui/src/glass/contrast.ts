// WCAG 2.x contrast helpers (used for the on-accent check and by tests/verify). No DOM needed.

export type RGBA = [number, number, number, number]; // 0..255, alpha 0..1

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb()/rgba() (comma or space syntax). Returns null if unknown. */
export function parseCssColor(c: string): RGBA | null {
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map((p) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p)));
    if (parts.length < 3 || parts.some((x) => !Number.isFinite(x))) return null;
    const a = parts.length > 3 ? (m[1].includes('%') && /\/\s*[\d.]+%/.test(m[1]) ? parts[3] / 255 : parts[3]) : 1;
    return [parts[0], parts[1], parts[2], a];
  }
  return null;
}

/** Source-over composite of `top` (with alpha) onto an opaque `bottom`. */
export function over(top: RGBA, bottom: RGBA): RGBA {
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
}

export function relativeLuminance([r, g, b]: RGBA): number {
  const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio (1..21) of two colours; translucent ones are composited over `base` (default black). */
export function contrastRatio(fg: string | RGBA, bg: string | RGBA, base: string | RGBA = [0, 0, 0, 1]): number {
  const P = (c: string | RGBA) => (typeof c === 'string' ? parseCssColor(c) : c) ?? [0, 0, 0, 1];
  const b0 = P(base);
  const bgc = over(P(bg), [b0[0], b0[1], b0[2], 1]);
  const fgc = over(P(fg), bgc);
  const [l1, l2] = [relativeLuminance(fgc), relativeLuminance(bgc)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** The better of near-black / white for text on `accent` (for themes that change the accent). */
export function pickOnAccent(accent: string, dark = '#0A0A0A', light = '#FFFFFF'): string {
  return contrastRatio(dark, accent) >= contrastRatio(light, accent) ? dark : light;
}

/** WCAG AA for normal text. */
export const AA_TEXT = 4.5;
