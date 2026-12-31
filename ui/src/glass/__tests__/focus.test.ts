// N-12: keyboard focus rings on text fields must exist on BOTH squircle paths. No DOM in vitest here
// (environment: node), so this checks the contract statically; the harness verify counts the ring pixels in Chrome.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOCUS_RING_WIDTH, nativeCorner, _setCornerShapeSupport } from '../squircle';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const glassCss = read('../glass.css');
const appCss = read('../../components/portal-ui.css');
const squircle = read('../squircle.ts');
const settings = read('../../components/SettingsModal.tsx');
const focusRing = read('../../components/FocusRing.tsx');
const components = ['ChatPanel.tsx', 'CommandPalette.tsx', 'Header.tsx', 'Sidebar.tsx', 'TerminalPanel.tsx']
  .map((f) => read(`../../components/${f}`)).join('\n');

describe('focus ring contract (N-12)', () => {
  it('glass.css shows the ring for focused text fields, on both ring layers (span = native, svg = SVG)', () => {
    expect(glassCss).toMatch(/\[data-pg-focus-ring\]:has\(:is\(input, textarea, select, \[contenteditable\]\):focus-visible\) > \.pg-sq-ring/);
    expect(glassCss).toMatch(/\[data-pg-focus-ring\]:focus-visible > \.pg-sq-ring \{ opacity: 1; \}/);
    expect(glassCss).toMatch(/span\.pg-sq-ring \{[^}]*box-shadow: inset 0 0 0 var\(--pg-focus-ring-width\) var\(--pg-focus-ring\)/);
    expect(glassCss).toMatch(/svg\.pg-sq-ring path \{[^}]*stroke: var\(--pg-focus-ring\)/);
    expect(glassCss).toMatch(/@supports not selector\(:has\(\*\)\)/); // engines without :has() fall back to :focus-within
    expect(glassCss).toContain(`--pg-focus-ring-width: ${FOCUS_RING_WIDTH}px`);
  });
  it('useFocusRing builds a native span or an SVG ring depending on the path', () => {
    // N-21: assert the behavior (a span ring for the native path, an SVG ring
    // otherwise), not internal variable names a rename would break.
    expect(squircle).toMatch(/createElement\('span'\)/);
    expect(squircle).toMatch(/createElementNS\([^,]+, 'svg'\)/);
    expect(squircle).toMatch(/'native'/);
    expect(focusRing).toMatch(/useFocusRing\(ref, \{ radius: corner\(r\) \}\)/);
  });
  it('chrome text fields sit in a focusRing / FocusRing host', () => {
    expect(components).toMatch(/className="pt-composer"[^>]*\bfocusRing\b/);
    expect(components).toMatch(/className="pt-searchbar"[^>]*\bfocusRing\b/);
    expect(components).toMatch(/<FocusRing[^>]*className="pt-palette-input-wrap"/);
    expect(components).toMatch(/<FocusRing[^>]*className="pt-search-wrap"/);
    expect(components).toMatch(/<FocusRing[^>]*className="pt-title-wrap"/);
    expect(components).toMatch(/<FocusRing[^>]*className="pt-item-edit-wrap"/);
  });
  it('chrome fields that hide their outline have a ring host, and the old SVG-only stroke rule is gone', () => {
    expect(appCss).not.toMatch(/\.pg-sq-layer path\[stroke\]/);
    for (const sel of ['.pt-composer textarea', '.pt-title', '.pt-palette-input', '.pt-searchbar input', '.pt-search', '.pt-item-edit']) {
      const re = new RegExp(sel.replace(/\./g, '\\.') + '[^{]*\\{[^}]*outline:\\s*none');
      expect(appCss, sel).toMatch(re);
    }
  });
  it('every text-like field in SettingsModal (input, number, select, textarea) sits directly in a FocusRing host', () => {
    // checkbox / colour inputs keep the browser's own focus outline (they never set outline: none)
    const fields = [...settings.matchAll(/<(input|select|textarea)\b/g)].filter((m) => !/^<input[^\n]{0,40}type="(checkbox|color)"/.test(settings.slice(m.index!, m.index! + 70)));
    expect(fields.length).toBeGreaterThanOrEqual(18);
    for (const m of fields) {
      const before = settings.slice(0, m.index!).trimEnd();
      expect(before, `field at offset ${m.index}: ${settings.slice(m.index!, m.index! + 50)}`).toMatch(/<(Ring|FocusRing)\b[^>]*>$/);
    }
    expect(settings).toMatch(/<FocusRing r="sm"/); // the Ring helper uses the same token as the fields' --pt-r (radius-sm)
    expect(appCss).toMatch(/\.pt-form input:not\(\[type="checkbox"\]\):not\(\[type="color"\]\), \.pt-form select, \.pt-form textarea \{[^}]*--pt-r: var\(--radius-sm\)/);
    expect(appCss).toMatch(/\.pt-focus-ring > input, \.pt-focus-ring > select, \.pt-focus-ring > textarea \{ display: block; width: 100%; \}/);
  });
  it('Settings fields that set outline: none have a ring host (no bare outline: none)', () => {
    expect(appCss).toMatch(/\.pt-form input:not\(\[type="checkbox"\]\):not\(\[type="color"\]\), \.pt-form select, \.pt-form textarea \{[^}]*outline: none/);
    expect(settings.match(/<Ring\b/g)!.length).toBeGreaterThanOrEqual(18);
  });
  it('native ring geometry matches the host (same border-radius and corner-shape)', () => {
    _setCornerShapeSupport(true);
    expect(nativeCorner(224, 33.5, 8, 0.6).br).toBeCloseTo(12.8);
    expect(nativeCorner(30, 30, 999, 0.6)).toMatchObject({ br: 15, shape: 'round', n: 2 });
    _setCornerShapeSupport(null);
  });
});
