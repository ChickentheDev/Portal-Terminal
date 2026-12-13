import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AA_TEXT, contrastRatio, parseCssColor, pickOnAccent, type RGBA } from '../contrast';
import { GLASS_BODY_LIFT } from '../sdf';
import {
  TINT_COVERAGE, TINT_COVERAGE_APPLY, TINT_COVERAGE_DEFINES, TINT_COVERAGE_GLSL, TINT_COVERAGE_GLSL_EXPR, glslFloat, tintCoverage,
} from '../tint';
import { GLASS_FS } from '../shaders';
import { THEMES, fg3Surfaces, themeFg3 } from '../../components/themes';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const glassCss = read('../glass.css');
const appCss = read('../../components/portal-ui.css');
const provider = read('../GlassProvider.tsx');
const shadersSrc = read('../shaders.ts');
const token = (css: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim() ?? '';

const ACCENT = '#FF7A1A';
const ON_ACCENT = /onAccent = '([^']+)'/.exec(provider)![1];

describe('contrast helpers', () => {
  it('parses colours and matches known WCAG ratios', () => {
    expect(parseCssColor('#FF7A1A')).toEqual([255, 122, 26, 1]);
    expect(parseCssColor('rgba(255,122,26,0.92)')).toEqual([255, 122, 26, 0.92]);
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#fff', '#FF7A1A')).toBeCloseTo(2.61, 1);   // Timmy's N-09 measurement
    expect(contrastRatio('#000', '#FF7A1A')).toBeCloseTo(8.05, 1);
  });
});

describe('on-accent pairs (N-09)', () => {
  it('token wiring: --on-accent comes from the provider default (#0A0A0A)', () => {
    expect(ACCENT.toUpperCase()).toBe('#FF7A1A');
    expect(ON_ACCENT).toBe('#0A0A0A');
    expect(token(glassCss, '--on-accent')).toBe(`var(--pg-on-accent, ${ON_ACCENT})`);
    expect(appCss).toMatch(/--on-accent:\s*var\(--pg-on-accent/);
    expect(pickOnAccent(ACCENT)).toBe(ON_ACCENT);
  });
  it('on-accent text is >= 4.5:1 on solid orange', () => {
    expect(contrastRatio(ON_ACCENT, ACCENT)).toBeGreaterThanOrEqual(AA_TEXT);
  });
  const webglBody = (alpha: number): RGBA => { const c = tintCoverage(alpha), l = GLASS_BODY_LIFT * 255; return [255 * c + l, 122 * c + l, 26 * c + l, 1]; };
  it('every orange-fill control uses var(--on-accent) for its text', () => {
    const classes = ['.pt-btn-new', '.pt-send', '.pt-btn.solid', '.pt-chip.on', '.pt-seg button.on'];
    for (const cls of classes) {
      const re = new RegExp(`${cls.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`);
      const rule = re.exec(appCss)?.[1] ?? '';
      expect(rule, `${cls} must set color: var(--on-accent)`).toMatch(/(^|;|\s)color:\s*var\(--on-accent\)/);
      expect(contrastRatio(ON_ACCENT, webglBody(1)), `${cls} WebGL body`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  it('the 0.1.2 WebGL body (0.6 coverage) was too dark for near-black text; 0.1.3 coverage fixes it', () => {
    expect(contrastRatio(ON_ACCENT, [255 * 0.552 + 4.6, 122 * 0.552 + 4.6, 26 * 0.552 + 4.6, 1])).toBeLessThan(AA_TEXT); // 0.92 @ 0.6
    expect(tintCoverage(1)).toBe(1);
    expect(tintCoverage(0.62)).toBeCloseTo(0.62 * 0.6, 6); // glass tints unchanged
  });
  it('white text is NOT used on orange fills (the 0.1.2 bug)', () => {
    for (const cls of ['.pt-btn-new', '.pt-send', '.pt-btn.solid', '.pt-chip.on']) {
      const re = new RegExp(`${cls.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`);
      const rule = re.exec(appCss)?.[1] ?? '';
      expect(rule, cls).not.toMatch(/color:\s*#fff/i);
    }
  });
});

describe('other text pairs stay AA on black glass', () => {
  const dark = ['#000', 'rgba(20,20,22,0.62)', 'rgba(10,10,11,0.72)', 'rgba(255,255,255,0.07)'];
  const orange = ['rgba(255,122,26,0.22)', 'rgba(255,122,26,0.14)', 'rgba(255,122,26,0.38)'];
  // surfaces muted text sits on in the app: base, the theme's bg2/bg3, chip / pane / field tints over black
  const surfaces = ['#000000', '#080808', '#151515', 'rgba(255,255,255,0.06)', 'rgba(255,255,255,0.12)', 'rgba(21,21,21,0.55)'];
  for (const name of ['--pt-fg', '--pt-fg2', '--pt-fg3']) {
    it(`${name} on base and dark panel tints`, () => {
      for (const p of dark) expect(contrastRatio(token(appCss, name), p, '#000'), p).toBeGreaterThanOrEqual(AA_TEXT);
    });
  }
  it('--pt-fg3 (muted text) is AA on solid black and every dark surface it sits on (was #6e6e6e, 4.12:1)', () => {
    const fg3 = token(appCss, '--pt-fg3');
    expect(fg3.toLowerCase()).toBe('#8a8a8a');
    expect(contrastRatio(fg3, '#000')).toBeGreaterThanOrEqual(AA_TEXT);
    for (const s of surfaces) expect(contrastRatio(fg3, s, '#000'), s).toBeGreaterThanOrEqual(AA_TEXT);
    expect(THEMES.dark.fg3.toLowerCase()).toBe(fg3.toLowerCase()); // the Black theme sets the same value inline
  });
  it('--pt-fg3 on the White theme is AA too (.pt-light and THEMES.light)', () => {
    const light = /\.pt-light\s*\{[^}]*--pt-fg3:\s*([^;]+);/.exec(appCss)![1].trim();
    for (const s of ['#ffffff', '#f7f7f7', '#ececec', '#e9edf2']) {
      expect(contrastRatio(light, s), `.pt-light on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(THEMES.light.fg3, s), `THEMES.light on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  it('every theme gets AA muted text on its bg / bg2 / bg3 (themes.ts mutedText nudges the v0.3.9 palettes)', () => {
    for (const name of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
      const v = THEMES[name], fg3 = themeFg3(name);
      for (const s of [v.bg, v.bg2, v.bg3]) expect(contrastRatio(fg3, s), `${name} ${fg3} on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  // D2-06: Timmy found White 4.35:1 (12% black on #fff), Warp Dark 4.22:1 and One Dark 4.30:1 (12% white on the base).
  // Independent check: composite the 12% overlay here rather than trusting fg3Surfaces.
  const over12 = (top: number, bottom: string) => {
    const n = parseInt(bottom.slice(1), 16);
    return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (top - v) * 0.12).toString(16).padStart(2, '0')).join('');
  };
  const themeNames = Object.keys(THEMES) as (keyof typeof THEMES)[];
  it('D2-06: every theme --pt-fg3 is AA on its base bg AND on a 12% overlay tint of the base', () => {
    for (const name of themeNames) {
      const v = THEMES[name], fg3 = themeFg3(name), light = name === 'light';
      const tinted = over12(light ? 0 : 255, v.bg);
      expect(contrastRatio(fg3, v.bg), `${name} ${fg3} on base ${v.bg}`).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(fg3, tinted), `${name} ${fg3} on 12% ${light ? 'black' : 'white'} tint ${tinted}`).toBeGreaterThanOrEqual(AA_TEXT);
      if (light) expect(contrastRatio(fg3, over12(255, v.bg)), `${name} on 12% white tint`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  it('D2-06: every theme --pt-fg3 is AA on every surface fg3Surfaces lists (bg, bg2, bg3, tinted base)', () => {
    for (const name of themeNames) {
      const v = THEMES[name], fg3 = themeFg3(name), list = fg3Surfaces(name);
      for (const b of [v.bg, v.bg2, v.bg3]) expect(list, `${name} lists ${b}`).toContain(b);
      expect(list, `${name} lists the tinted base`).toContain(over12(name === 'light' ? 0 : 255, v.bg));
      for (const s of list) expect(contrastRatio(fg3, s), `${name} ${fg3} on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
  it('D2-06: the themes Timmy flagged now pass (White, Warp Dark, One Dark)', () => {
    expect(themeFg3('light').toLowerCase()).toBe('#585858');
    expect(themeFg3('warp-dark').toLowerCase()).toBe('#a0a3a7');
    expect(themeFg3('one-dark').toLowerCase()).toBe('#b3b6b9');
    expect(contrastRatio(themeFg3('light'), over12(0, '#ffffff'))).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio('#666666', over12(0, '#ffffff'))).toBeLessThan(AA_TEXT); // the old White value (sanity: the check can fail)
  });
  it('--pt-fg (white) on translucent orange accents', () => {
    for (const p of orange) expect(contrastRatio(token(appCss, '--pt-fg'), p, '#000'), p).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

// N-14 / N-17 / N-19: the WebGL body colour must come from the same constant as the TS mirror.
// TINT_COVERAGE (tint.ts) is the single source: it generates the GLSL #defines + pgTintCoverage() and
// shaders.ts injects that chunk and the apply statement into GLASS_FS. We check the generated shader
// string (not source typography) and evaluate pgTintCoverage by parsing its formals (N-19: a rename of
// `a` → `alpha`, or Prettier wrapping `${TINT_COVERAGE_GLSL}`, must not break the test).
describe('shader tint coverage (GLSL) shares TINT_COVERAGE and keeps on-accent AA (N-14, N-17, N-19)', () => {
  const need = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };
  const fn = TINT_COVERAGE_GLSL.match(
    /float\s+pgTintCoverage\s*\(\s*float\s+(\w+)\s*,\s*float\s+(\w+)\s*\)\s*\{\s*return\s+([^;]+);/,
  );
  need(!!fn, 'could not find pgTintCoverage(float, float) in TINT_COVERAGE_GLSL');
  const [, pAlpha, pFres, expr] = fn!;
  const glslCoverage = new Function(
    pAlpha, pFres, ...Object.values(TINT_COVERAGE_DEFINES), `
    const mix = (x, y, t) => x + (y - x) * t;
    const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
    const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
    return ${expr};`,
  ) as (...args: number[]) => number;
  const keys = Object.keys(TINT_COVERAGE_DEFINES) as (keyof typeof TINT_COVERAGE)[];
  const gl = (a: number, fres = 0) => glslCoverage(a, fres, ...keys.map((k) => TINT_COVERAGE[k]));

  it('TINT_COVERAGE is the named constant (glass tints 0.6·alpha, alpha > 0.75 ramps to solid)', () => {
    expect(TINT_COVERAGE).toEqual({ base: 0.6, rampStart: 0.75, fresnel: 0.5 });
    expect(tintCoverage(1)).toBe(1);
    expect(tintCoverage(0.62)).toBeCloseTo(0.62 * TINT_COVERAGE.base, 9);
  });
  it('the generated GLSL chunk defines every TINT_COVERAGE field from the constant', () => {
    for (const k of keys) {
      const line = `#define ${TINT_COVERAGE_DEFINES[k]} ${glslFloat(TINT_COVERAGE[k])}`;
      need(TINT_COVERAGE_GLSL.split('\n').includes(line), `could not find "${line}" in TINT_COVERAGE_GLSL (tint.ts)`);
      need(TINT_COVERAGE_GLSL_EXPR.includes(TINT_COVERAGE_DEFINES[k]), `TINT_COVERAGE_GLSL_EXPR does not use ${TINT_COVERAGE_DEFINES[k]}`);
    }
    need(/^[\w\s.(),*+-]+$/.test(TINT_COVERAGE_GLSL_EXPR) && !/\d\.\d*[1-9]/.test(TINT_COVERAGE_GLSL_EXPR.replace(/PG_\w+/g, '')),
      'TINT_COVERAGE_GLSL_EXPR must not hard-code coverage numbers (only 0.0 / 1.0 and the PG_TINT_COV_* defines)');
  });
  it('shaders.ts injects TINT_COVERAGE into GLASS_FS and applies the tint through it', () => {
    const interpolates = (name: string) => new RegExp('\\$\\{\\s*' + name + '\\s*\\}').test(shadersSrc);
    need(shadersSrc.includes("from './tint'") && interpolates('TINT_COVERAGE_GLSL'),
      'could not find TINT_COVERAGE in shaders.ts (GLASS_FS must interpolate TINT_COVERAGE_GLSL imported from ./tint)');
    need(interpolates('TINT_COVERAGE_APPLY'),
      'could not find TINT_COVERAGE_APPLY in shaders.ts (GLASS_FS must apply the tint with TINT_COVERAGE_APPLY)');
    need(GLASS_FS.includes(TINT_COVERAGE_GLSL), 'could not find TINT_COVERAGE in GLASS_FS (the generated #define chunk is missing)');
    need(GLASS_FS.includes(TINT_COVERAGE_APPLY), `could not find "${TINT_COVERAGE_APPLY}" in GLASS_FS`);
    const mixes = GLASS_FS.split('tint.rgb').length - 1;
    need(mixes === 1, `GLASS_FS mixes tint.rgb ${mixes} times; the tint must be applied only via pgTintCoverage()`);
    need(!/\bcov\s*=/.test(GLASS_FS), 'GLASS_FS has a local "cov =" coverage; use pgTintCoverage() from tint.ts instead');
    for (const k of keys) {
      const uses = GLASS_FS.split(TINT_COVERAGE_DEFINES[k]).length - 1;
      need(uses === 2, `${TINT_COVERAGE_DEFINES[k]} appears ${uses} times in GLASS_FS (expected its #define and one use)`);
    }
  });
  it('GLSL pgTintCoverage == tintCoverage for alpha 0..1 and fresnel 0..1', () => {
    for (let i = 0; i <= 100; i++) {
      const a = i / 100;
      for (const fres of [0, 0.25, 0.5, 1]) expect(gl(a, fres)).toBeCloseTo(tintCoverage(a, fres), 9);
    }
  });
  it('a solid orange primary as the GLSL draws it keeps near-black text >= 4.5:1', () => {
    const c = gl(1, 0), l = GLASS_BODY_LIFT * 255;
    expect(contrastRatio(ON_ACCENT, [255 * c + l, 122 * c + l, 26 * c + l, 1])).toBeGreaterThanOrEqual(AA_TEXT);
  });
  it('a solid orange primary as the TS mirror draws it keeps near-black text >= 4.5:1', () => {
    const c = tintCoverage(1), l = GLASS_BODY_LIFT * 255;
    expect(contrastRatio(ON_ACCENT, [255 * c + l, 122 * c + l, 26 * c + l, 1])).toBeGreaterThanOrEqual(AA_TEXT);
  });
});
