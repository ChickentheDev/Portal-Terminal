// Themes (Brad). Brand (Sam, 2026-12-05): BLACK background, WHITE text, ORANGE accent.
// The default 'dark' theme is the brand theme; the other v0.3.9 themes stay as options
// with their own colours (copied from v0.3.9 styles.css body[data-theme=…]).
// BRAND_ACCENT is the one value to change for a brand colour change: it feeds the glass
// backdrop glow, accent glass (tabs, seg thumb, droplet), status dots, cards and buttons.
import type { Settings } from '../api';

export const BRAND_ACCENT = '#ff7a1a'; // vivid orange (no hex in /workspace/portal-terminal-marketing yet)
/** Text/icons on a solid accent fill: near-black on brand orange (white on #FF7A1A is only 2.61:1, fails AA). */
export const ON_ACCENT_DARK = '#0a0a0a';
export const BRAND_ACCENT_INK = ON_ACCENT_DARK;
const lum = (hex: string) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** --on-accent: whichever of near-black / white has the better contrast on `accent` (always near-black for the brand orange). */
export function onAccent(accent: string): string {
  const L = lum(accent), black = (L + 0.05) / (lum(ON_ACCENT_DARK) + 0.05), white = 1.05 / (L + 0.05);
  return black >= white ? ON_ACCENT_DARK : '#ffffff';
}

interface V039 { bg: string; bg2: string; bg3: string; line: string; line2: string; fg: string; fg2: string; fg3: string; invBg: string; invFg: string; accent: string; ok: string; err: string }

export const THEMES: Record<Settings['theme'], V039 & { label: string }> = {
  dark: { label: 'Black', bg: '#000000', bg2: '#080808', bg3: '#151515', line: '#242424', line2: '#3a3a3a', fg: '#ffffff', fg2: '#b4b4b4', fg3: '#767676', invBg: '#ffffff', invFg: '#000000', accent: BRAND_ACCENT, ok: '#7ed491', err: '#ff6b6b' },
  light: { label: 'White', bg: '#ffffff', bg2: '#f7f7f7', bg3: '#ececec', line: '#e0e0e0', line2: '#c2c2c2', fg: '#0a0a0a', fg2: '#555555', fg3: '#8c8c8c', invBg: '#0a0a0a', invFg: '#ffffff', accent: BRAND_ACCENT, ok: '#1a7f37', err: '#cf222e' },
  'warp-dark': { label: 'Warp Dark', bg: '#191c20', bg2: '#20242a', bg3: '#2a2f36', line: '#2e333a', line2: '#454b54', fg: '#eaeae8', fg2: '#a3a7ad', fg3: '#6f747b', invBg: '#eaeae8', invFg: '#191c20', accent: '#ffc24b', ok: '#7ed491', err: '#ff6b6b' },
  dracula: { label: 'Dracula', bg: '#282a36', bg2: '#343746', bg3: '#44475a', line: '#44475a', line2: '#6272a4', fg: '#f8f8f2', fg2: '#bd93f9', fg3: '#6272a4', invBg: '#f8f8f2', invFg: '#282a36', accent: '#bd93f9', ok: '#7ed491', err: '#ff6b6b' },
  nord: { label: 'Nord', bg: '#2e3440', bg2: '#3b4252', bg3: '#434c5e', line: '#3b4252', line2: '#4c566a', fg: '#eceff4', fg2: '#d8dee9', fg3: '#7b8694', invBg: '#eceff4', invFg: '#2e3440', accent: '#88c0d0', ok: '#7ed491', err: '#ff6b6b' },
  'solarized-dark': { label: 'Solarized Dark', bg: '#002b36', bg2: '#073642', bg3: '#0a4a5a', line: '#073642', line2: '#586e75', fg: '#839496', fg2: '#93a1a1', fg3: '#586e75', invBg: '#eee8d5', invFg: '#002b36', accent: '#2aa198', ok: '#7ed491', err: '#ff6b6b' },
  'one-dark': { label: 'One Dark', bg: '#282c34', bg2: '#2c313a', bg3: '#3a404d', line: '#3a404d', line2: '#4b5263', fg: '#abb2bf', fg2: '#7f848e', fg3: '#565c64', invBg: '#abb2bf', invFg: '#282c34', accent: '#61afef', ok: '#7ed491', err: '#ff6b6b' },
};

export interface GlassTheme {
  name: Settings['theme'];
  accent: string;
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
  return { name, accent, base, bgRgb: rgb(t.bg), light, v: t };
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
    '--pt-fg': v.fg, '--pt-fg2': v.fg2, '--pt-fg3': v.fg3, '--pt-ok': v.ok, '--pt-bad': v.err,
    '--pt-line': a(v.line2, 0.45), '--pt-field': g.light ? 'rgba(0,0,0,.04)' : a(v.bg3, 0.35),
    '--pt-accent': g.accent, '--on-accent': onAccent(g.accent), '--pt-accent-ink': onAccent(g.accent),
    '--pt-inv-bg': v.invBg, '--pt-inv-fg': v.invFg, '--pt-bg3': a(v.bg3, 0.55),
  };
}
