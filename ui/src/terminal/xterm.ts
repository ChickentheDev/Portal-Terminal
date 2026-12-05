// xterm.js setup: WebGL renderer first, canvas fallback, DOM last.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import { CanvasAddon } from '@xterm/addon-canvas';
import '@xterm/xterm/css/xterm.css';
import { MONO_STACKS, TERM_THEMES } from './themes';

export type RendererKind = 'webgl' | 'canvas' | 'dom';

export interface XtermBundle {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  renderer: () => RendererKind;
}

export interface XtermOptions {
  fontSize: number;
  fontFamily: string;
  theme: string;
  /** Force a renderer (for perf comparisons / debugging), e.g. ?renderer=dom */
  forceRenderer?: RendererKind | null;
  onRendererChange?: (r: RendererKind) => void;
}

export function createXterm(host: HTMLElement, o: XtermOptions): XtermBundle {
  const term = new Terminal({
    fontFamily: MONO_STACKS[o.fontFamily] ?? MONO_STACKS.system,
    fontSize: o.fontSize,
    cursorBlink: true,
    scrollback: 5000, // v0.3.9 value
    theme: TERM_THEMES[o.theme] ?? TERM_THEMES.dark,
    macOptionIsMeta: true,
    allowProposedApi: true, // search decorations + result counts
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.open(host);

  let kind: RendererKind = 'dom';
  const set = (k: RendererKind) => { kind = k; o.onRendererChange?.(k); };
  const tryCanvas = () => {
    if (o.forceRenderer === 'dom') return set('dom');
    try { term.loadAddon(new CanvasAddon()); set('canvas'); } catch { set('dom'); }
  };
  if (o.forceRenderer === 'canvas' || o.forceRenderer === 'dom') tryCanvas();
  else {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => { webgl.dispose(); tryCanvas(); });
      term.loadAddon(webgl);
      set('webgl');
    } catch {
      tryCanvas();
    }
  }
  return { term, fit, search, renderer: () => kind };
}
