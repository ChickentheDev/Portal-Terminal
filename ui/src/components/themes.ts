// Themes (Brad). Brand (Sam, 2026-12-05): BLACK background, WHITE text, ORANGE accent.
// The default 'dark' theme is the brand theme; the other v0.3.9 themes stay as options
// with their own colours (copied from v0.3.9 styles.css body[data-theme=…]).
// BRAND_ACCENT is the one value to change for a brand colour change: it feeds the glass
// backdrop glow, accent glass (tabs, seg thumb, droplet), status dots, cards and buttons.
import type { Settings } from '../api';
import { AA_TEXT, contrastRatio, pickOnAccent } from '../glass';

export const BRAND_ACCENT = '#ff7a1a'; // vivid orange (no hex in /workspace/portal-terminal-marketing yet)

interface V039 { bg: string; bg2: string; bg3: string; line: string; line2: string; fg: string; fg2: string; fg3: string; invBg: string; invFg: string; accent: string; ok: string; err: string }

export const THEMES: Record<Settings['theme'], V039 & { label: string }> = {
  dark: { label: 'Black', bg: '#000000', bg2: '#080808', bg3: '#151515', line: '#242424', line2: '#3a3a3a', fg: '#ffffff', fg2: '#b4b4b4', fg3: '#8a8a8a', invBg: '#ffffff', invFg: '#000000', accent: BRAND_ACCENT, ok: '#7ed491', err: '#ff6b6b' },
  light: { label: 'White', bg: '#ffffff', bg2: '#f7f7f7', bg3: '#ececec', line: '#e0e0e0', line2: '#c2c2c2', fg: '#0a0a0a', fg2: '#555555', fg3: '#666666', invBg: '#0a0a0a', invFg: '#ffffff', accent: BRAND_ACCENT, ok: '#1a7f37', err: '#cf222e' },
  'warp-dark': { label: 'Warp Dark', bg: '#191c20', bg2: '#20242a', bg3: '#2a2f36', line: '#2e333a', line2: '#454b54', fg: '#eaeae8', fg2: '#a3a7ad', fg3: '#6f747b', invBg: '#eaeae8', invFg: '#191c20', accent: '#ffc24b', ok: '#7ed491', err: '#ff6b6b' },
  dracula: { label: 'Dracula', bg: '#282a36', bg2: '#343746', bg3: '#44475a', line: '#44475a', line2: '#6272a4', fg: '#f8f8f2', fg2: '#bd93f9', fg3: '#6272a4', invBg: '#f8f8f2', invFg: '#282a36', accent: '#bd93f9', ok: '#7ed491', err: '#ff6b6b' },
  nord: { label: 'Nord', bg: '#2e3440', bg2: '#3b4252', bg3: '#434c5e', line: '#3b4252', line2: '#4c566a', fg: '#eceff4', fg2: '#d8dee9', fg3: '#7b8694', invBg: '#eceff4', invFg: '#2e3440', accent: '#88c0d0', ok: '#7ed491', err: '#ff6b6b' },
  'solarized-dark': { label: 'Solarized Dark', bg: '#002b36', bg2: '#073642', bg3: '#0a4a5a', line: '#073642', line2: '#586e75', fg: '#839496', fg2: '#93a1a1', fg3: '#586e75', invBg: '#eee8d5', invFg: '#002b36', accent: '#2aa198', ok: '#7ed491', err: '#ff6b6b' },
  'one-dark': { label: 'One Dark', bg: '#282c34', bg2: '#2c313a', bg3: '#3a404d', line: '#3a404d', line2: '#4b5263', fg: '#abb2bf', fg2: '#7f848e', fg3: '#565c64', invBg: '#abb2bf', invFg: '#282c34', accent: '#61afef', ok: '#7ed491', err: '#ff6b6b' },
};

const hex = ([r, g, b]: number[]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mixHex = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
/** Overlay tints (D2-06): hover / chip / field tints of up to 12% white (dark themes) or 12% black (light themes). */
const TINT_WHITE = [255, 255, 255] as const, TINT_BLACK = [0, 0, 0] as const, TINT_MAX = 0.12;
const overHex = (top: readonly number[], a: number, bottom: string) => hex(rgb(bottom).map((v, i) => v + (top[i] - v) * a));

/** Every surface --pt-fg3 can sit on for a theme (D2-06): the base bg, the elevated bg2 / bg3 (plus the White theme's
 *  glass base #e9edf2), and the base with a 12% overlay tint (12% white on dark themes, 12% black on White).
 *  White also gets 12% black over its elevated surfaces. */
export function fg3Surfaces(name: Settings['theme']): string[] {
  const v = THEMES[name], light = name === 'light';
  const base = [v.bg, v.bg2, v.bg3, ...(light ? ['#e9edf2'] : [])];
  const out = [...base, overHex(light ? TINT_BLACK : TINT_WHITE, TINT_MAX, v.bg)];
  if (light) for (const b of base.slice(1)) out.push(overHex(TINT_BLACK, TINT_MAX, b));
  return out;
}

/** Muted text (--pt-fg3) as AA (>= 4.5:1) on all of `surfaces`: nudged toward the theme's own text colour,
 *  or toward white/black when that text colour is itself too weak (Solarized). The brand Black theme already passes unchanged. */
export function mutedText(fg3: string, fg: string, surfaces: string[], need = AA_TEXT + 0.1): string {
  const ok = (c: string) => surfaces.every((sf) => contrastRatio(c, sf) >= need);
  if (ok(fg3)) return fg3;
  const light = rgb(surfaces[0]).reduce((a, b) => a + b, 0) > 384;
  const target = ok(fg) ? fg : light ? '#000000' : '#ffffff';
  for (let i = 1; i <= 40; i++) { const c = mixHex(fg3, target, i / 40); if (ok(c)) return c; }
  return target;
}
export const themeFg3 = (name: Settings['theme']) => { const v = THEMES[name]; return mutedText(v.fg3, v.fg, fg3Surfaces(name)); };

export interface GlassTheme {
  name: Settings['theme'];
  accent: string;
  /** Text/icons on a solid accent fill: the canonical glass helper (near-black #0A0A0A on brand orange, 7.6:1; white is only 2.6:1). Passed to GlassProvider onAccent. */
  onAccent: string;
  base: string;
  bgRgb: [number, number, number];
  light: boolean;
  v: V039;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export function glassTheme(s: Settings): GlassTheme {
  const name = (THEMES[s.theme as Settings['theme']] ? s.theme : 'dark') as Settings['theme'];
  const t = THEMES[name];
  const accent = /^#[0-9a-f]{6}$/i.test(s.accent || '') ? s.accent : t.accent; // Settings accent override (v0.3.9)
  const light = name === 'light';
  // The aurora needs a little light in the base even for pure black / white.
  const base = light ? '#e9edf2' : t.bg; // brand: pure black + the accent glow from the shader
  return { name, accent, onAccent: pickOnAccent(accent), base, bgRgb: rgb(t.bg), light, v: t };
}

/** Theme background as a glass tint with the given strength. */
export const tint = (g: GlassTheme, a: number) => `rgba(${g.bgRgb[0]},${g.bgRgb[1]},${g.bgRgb[2]},${a})`;

export function accentRgba(g: GlassTheme, a: number) {
  const [r, gg, b] = rgb(g.accent);
  return `rgba(${r},${gg},${b},${a})`;
}

/** CSS variables for the panels (set on the glass root so portaled overlays inherit them). */
export function themeVars(g: GlassTheme): Record<string, string> {
  const v = g.v, a = (hex: string, al: number) => { const [r, gg, b] = rgb(hex); return `rgba(${r},${gg},${b},${al})`; };
  return {
    '--pt-fg': v.fg, '--pt-fg2': v.fg2, '--pt-fg3': themeFg3(g.name), '--pt-ok': v.ok, '--pt-bad': v.err,
    '--pt-line': a(v.line2, 0.45), '--pt-field': g.light ? 'rgba(0,0,0,.04)' : a(v.bg3, 0.35),
    '--pt-accent': g.accent,
    '--pt-inv-bg': v.invBg, '--pt-inv-fg': v.invFg, '--pt-bg3': a(v.bg3, 0.55),
  };
}
