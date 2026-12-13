// dev2 UI batch: static contract for the split divider, search toggles and copy feedback (environment: node, so no DOM).
// The harness verify (verify-dev2.mjs) exercises the real behaviour in headless Chrome.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const term = read('../../components/TerminalPanel.tsx');
const controls = read('../../components/controls.tsx');
const cards = read('../../components/ChatCards.tsx');
const css = read('../../components/portal-ui.css');

describe('split divider', () => {
  it('clamps to 20-80% and resets to 50/50', () => {
    expect(term).toMatch(/SPLIT_MIN = 20/);
    expect(term).toMatch(/SPLIT_MAX = 80/);
    expect(term).toMatch(/onDoubleClick/);
  });
  it('is an accessible, keyboard-operable separator using pointer capture', () => {
    expect(term).toMatch(/role="separator"/);
    expect(term).toMatch(/aria-valuenow/);
    expect(term).toMatch(/aria-valuemin/);
    expect(term).toMatch(/aria-valuemax/);
    expect(term).toMatch(/tabIndex=\{0\}/);
    expect(term).toMatch(/setPointerCapture/);
    for (const k of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) expect(term).toContain(k);
  });
  it('highlights in the accent colour on hover / drag / keyboard focus', () => {
    expect(css).toMatch(/\.pt-divider:hover::after[^{]*\{[^}]*var\(--pg-accent\)/s);
    expect(css).toMatch(/\.pt-divider\.is-dragging::after|\.pt-divider[^{]*\.is-dragging|is-dragging/);
  });
});

describe('terminal search toggles', () => {
  it('exposes match-case and regex as aria-pressed toggles with Alt+C / Alt+R', () => {
    expect(term).toMatch(/aria-pressed=\{opts\.caseSensitive\}/);
    expect(term).toMatch(/aria-pressed=\{opts\.regex\}/);
    expect(term).toMatch(/altKey/);
  });
  it('validates a regex before handing it to SearchAddon (it does not guard new RegExp)', () => {
    expect(term).toMatch(/new RegExp\(/);
    expect(term).toContain('Invalid regex');
    expect(term).toMatch(/aria-invalid/);
  });
  it('passes caseSensitive + regex through to SearchAddon', () => {
    expect(term).toMatch(/caseSensitive: (o|opts)\.caseSensitive/);
    expect(term).toMatch(/regex: (o|opts)\.regex/);
  });
});

describe('copy feedback', () => {
  it('CopyButton keeps Greg\'s writeClipboardText call and flashes "Copied"', () => {
    expect(controls).toMatch(/import { writeClipboardText } from '..\/api'/);
    expect(controls).toMatch(/writeClipboardText\(/);
    expect(controls).toContain("'Copied'");
    expect(controls).toMatch(/role="status"/);
  });
  it('chat cards and command blocks use CopyButton instead of calling the clipboard themselves', () => {
    expect((cards.match(/<CopyButton/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect((term.match(/<CopyButton/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(cards).not.toMatch(/writeClipboardText/);
    expect(term).not.toMatch(/writeClipboardText/);
  });
  it('reserves the Copied width so the button never shifts', () => {
    expect(css).toMatch(/\.pt-copy \{ display: inline-grid/);
    expect(css).toMatch(/\.pt-copy > span \{ grid-area: 1 \/ 1/);
  });
});
