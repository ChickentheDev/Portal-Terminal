// xterm.js setup. Renderer policy (Greg, dev1.2, after Timmy's QA M1):
//   * WebGL (@xterm/addon-webgl) only on hardware GL (app_info.hardwareGl), only
//     while the pane is visible, and only within a page-wide budget of WebGL
//     contexts (browsers cap live contexts, ~16 in Chromium, and the Liquid
//     Glass layer needs its own). Hidden panes drop their context.
//   * DOM (xterm's built-in renderer) in every other case: no hardware GL,
//     budget exhausted, hidden pane, or a lost context. Measured on software GL
//     (Timmy, bench/results/): the canvas addon was SLOWER than v0.3.9's DOM
//     renderer (flood +42..81%, new tab +28%, typing p95 3x) and DOM beat it
//     everywhere, so canvas is never picked automatically.
//   * Canvas (@xterm/addon-canvas) only when forced: PORTAL_RENDERER=canvas /
//     ?renderer=canvas (QA, comparisons).
// Versions: @xterm/xterm 5.5.0, addon-webgl 0.18.0, addon-canvas 0.7.0,
// addon-fit 0.10.0, addon-search 0.15.0.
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
  /**
   * Visible panes may hold a WebGL context; hidden ones release it (DOM
   * renderer while hidden). Call on tab switch / split changes.
   */
  setVisible?: (visible: boolean) => void;
  /**
   * Glass hook for Brad: while enabled, every xterm render is copied
   * synchronously (inside term.onRender, so the WebGL drawing buffer is still
   * valid without preserveDrawingBuffer) into `target`, a 2D canvas sized to
   * the xterm screen in device pixels. Returns a disposer, or null on the DOM
   * renderer (nothing to copy). `onCopied` fires after each copy.
   */
  mirrorTo?: (target: HTMLCanvasElement, onCopied?: () => void) => (() => void) | null;
  /** Force a full repaint (and a mirror copy if one is active). */
  refresh?: () => void;
  /** Dispose addons + terminal; releases the WebGL context budget slot. */
  dispose?: () => void;
}

export interface XtermOptions {
  fontSize: number;
  fontFamily: string;
  theme: string;
  /** Force a renderer (for perf comparisons / debugging), e.g. ?renderer=dom */
  forceRenderer?: RendererKind | null;
  onRendererChange?: (r: RendererKind) => void;
}

/** Live xterm WebGL contexts allowed page-wide (leaves room for glass). */
export const WEBGL_TERMINAL_BUDGET = 6;
let liveWebgl = 0;
export const webglContextsInUse = () => liveWebgl;

/**
 * Is WebGL backed by a software rasterizer (Mesa llvmpipe/softpipe,
 * SwiftShader)? There a WebGL xterm renderer is not faster than DOM but
 * costs ~+100 MB PSS and ~+100 ms on the first tab (measured with Timmy's
 * bench on Xvfb; bench/results/baseline-2026-12-05.md), so auto mode picks
 * the DOM renderer. Probed once; the probe context is released right away.
 */
let softwareGl: boolean | null = null;
let glName = '';
/** GL renderer string seen by the probe ('' before the first probe). */
export const glRendererName = () => glName;
/** Backend hint (app_info.hardwareGl). WebKitGTK masks the renderer string, so
 * the probe below only catches browsers that report llvmpipe/SwiftShader. */
let hwHint: boolean | null = null;
export function setHardwareGlHint(hw: boolean) { hwHint = hw; if (!hw) softwareGl = true; }
export function isSoftwareGl(): boolean {
  if (hwHint === false) return true;
  if (softwareGl !== null) return softwareGl;
  softwareGl = false;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) { softwareGl = true; glName = 'none'; return true; }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    glName = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    softwareGl = /llvmpipe|softpipe|swiftshader|software|swrast/i.test(glName);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { softwareGl = true; glName = 'error'; }
  return softwareGl;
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
  let webgl: WebglAddon | null = null;
  let canvas: CanvasAddon | null = null;
  let webglBroken = false; // context lost once -> stay on the DOM renderer
  let disposed = false;
  const set = (k: RendererKind) => { if (k !== kind) { kind = k; o.onRendererChange?.(k); } };
  const wantWebgl = () =>
    !webglBroken && o.forceRenderer !== 'canvas' && o.forceRenderer !== 'dom' &&
    (o.forceRenderer === 'webgl' || !isSoftwareGl());

  const dropWebgl = () => {
    if (!webgl) return;
    const w = webgl; webgl = null; liveWebgl--;
    try { w.dispose(); } catch { /* already gone */ }
  };
  const useCanvas = () => {
    if (canvas) return set('canvas');
    try { canvas = new CanvasAddon(); term.loadAddon(canvas); set('canvas'); }
    catch { canvas = null; set('dom'); }
  };
  const dropCanvas = () => { if (canvas) { try { canvas.dispose(); } catch { /* */ } canvas = null; } };
  // Everything that is not WebGL: DOM, unless canvas was explicitly forced.
  const useFallback = () => {
    if (o.forceRenderer === 'canvas') return useCanvas();
    dropCanvas();
    set('dom');
  };
  const useWebgl = (): boolean => {
    if (webgl) return true;
    if (!wantWebgl() || liveWebgl >= WEBGL_TERMINAL_BUDGET) return false;
    try {
      const w = new WebglAddon();
      // Lost context (GPU reset, too many contexts): stay on DOM for this pane.
      w.onContextLoss(() => { webglBroken = true; dropWebgl(); if (!disposed) useFallback(); });
      dropCanvas();
      term.loadAddon(w);
      webgl = w; liveWebgl++;
      set('webgl');
      return true;
    } catch { return false; }
  };

  // Start visible (the caller hides it with setVisible(false) if needed).
  if (!useWebgl()) useFallback();
  // `set('dom')` is a no-op for the default kind, so announce the initial renderer.
  if (kind === 'dom') o.onRendererChange?.(kind);

  const setVisible = (visible: boolean) => {
    if (disposed) return;
    if (visible) { if (!webgl && useWebgl()) return; if (!webgl) useFallback(); }
    else if (webgl) { dropWebgl(); useFallback(); }
  };

  let mirror: { target: HTMLCanvasElement; ctx: CanvasRenderingContext2D; onCopied?: () => void } | null = null;
  const copy = () => {
    if (!mirror) return;
    const screen = host.querySelector('.xterm-screen');
    if (!screen) return;
    const layers = Array.from(screen.querySelectorAll('canvas')).filter((c) => c.width > 0);
    if (!layers.length) return;
    const { target, ctx } = mirror;
    const w = layers[0].width, h = layers[0].height;
    if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
    ctx.clearRect(0, 0, w, h);
    for (const c of layers) ctx.drawImage(c, 0, 0, w, h);
    mirror.onCopied?.();
  };
  const renderSub = term.onRender(copy);

  const mirrorTo = (target: HTMLCanvasElement, onCopied?: () => void) => {
    if (kind === 'dom') return null;
    const ctx = target.getContext('2d');
    if (!ctx) return null;
    mirror = { target, ctx, onCopied };
    term.refresh(0, term.rows - 1);
    return () => { if (mirror?.target === target) mirror = null; };
  };
  const refresh = () => term.refresh(0, term.rows - 1);
  const dispose = () => {
    if (disposed) return;
    disposed = true; mirror = null;
    renderSub.dispose();
    dropWebgl();
    // xterm 5.5 Viewport queues setTimeout(0) syncScrollArea in open();
    // disposing in the same turn (React StrictMode) throws on .dimensions.
    setTimeout(() => { try { term.dispose(); } catch { /* already gone */ } }, 0);
  };

  return { term, fit, search, renderer: () => kind, setVisible, mirrorTo, refresh, dispose };
}
