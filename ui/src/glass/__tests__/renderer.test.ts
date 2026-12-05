import { beforeEach, describe, expect, it } from 'vitest';
import { GlassRenderer, planChunks, webgl2Supported, _resetSupportCache, type PanelGPU } from '../renderer';
import { MAX_PANELS } from '../shaders';

/** Minimal fake WebGL2 context: records calls; a lost context cannot compile (like the real thing). */
function fakeGL() {
  const state = { lost: false, calls: [] as string[], loseCalls: 0, uniform4fvLens: [] as number[], draws: 0, created: 0, deleted: 0 };
  const loseExt = { loseContext: () => { state.loseCalls++; state.lost = true; }, restoreContext: () => { state.lost = false; } };
  const obj = () => { state.created++; return {}; };
  const gl: any = new Proxy({}, {
    get(_t, k: string) {
      if (k === 'isContextLost') return () => state.lost;
      if (k === 'getExtension') return (n: string) => (n === 'WEBGL_lose_context' ? loseExt : null);
      if (k === 'getShaderParameter' || k === 'getProgramParameter') return () => !state.lost;
      if (k === 'getShaderInfoLog' || k === 'getProgramInfoLog') return () => null;
      if (k === 'getParameter') return () => 'FakeGL';
      if (k === 'getUniformLocation') return () => ({});
      if (/^create/.test(k)) return obj;
      if (/^delete/.test(k)) return () => { state.deleted++; };
      if (k === 'uniform4fv') return (_l: unknown, v: Float32Array) => { state.uniform4fvLens.push(v.length); };
      if (k === 'drawArrays') return () => { state.draws++; };
      if (/^[A-Z_0-9]+$/.test(k)) return 1;
      return (..._a: unknown[]) => { state.calls.push(k); };
    },
  });
  return { gl, state };
}

function fakeCanvas(gl: any) {
  return { width: 0, height: 0, getContext: () => gl } as unknown as HTMLCanvasElement;
}

const panel = (i: number, group = i): PanelGPU => ({
  rect: [i * 10, 10, 8, 8], radius: 4, merge: 0, group, bezel: 6, tint: [0, 0, 0, 0.3],
  refraction: 14, chroma: 0.2, frost: 0.3, opacity: 1, lift: 0, press: 0, specular: 1, shadow: 0.2,
});
const frame = (own: PanelGPU[]) => ({
  css: [800, 600] as [number, number], dpr: 1, time: 0, light: [0, -1] as [number, number],
  backdrop: { mode: 'aurora' as const, accent: [0, 1, 1] as [number, number, number], base: [0, 0, 0] as [number, number, number] },
  lower: [], own, sources: [],
});

describe('GlassRenderer lifecycle (G-01 StrictMode)', () => {
  it('dispose() frees GL objects but never loses the context', () => {
    const { gl, state } = fakeGL();
    const r = new GlassRenderer(fakeCanvas(gl), false);
    r.render(frame([panel(0)]));
    r.dispose();
    expect(state.loseCalls).toBe(0);
    expect(state.lost).toBe(false);
    expect(state.deleted).toBeGreaterThan(5);
    r.dispose(); // idempotent
  });

  it('mount -> unmount -> mount on the same canvas works (React StrictMode)', () => {
    const { gl, state } = fakeGL();
    const canvas = fakeCanvas(gl);
    new GlassRenderer(canvas, false).dispose();
    const r2 = new GlassRenderer(canvas, false);
    r2.render(frame([panel(0)]));
    expect(state.draws).toBeGreaterThan(0);
  });

  it('refuses to build on a lost context instead of failing later', () => {
    const { gl, state } = fakeGL();
    state.lost = true;
    expect(() => new GlassRenderer(fakeCanvas(gl), false)).toThrow(/lost/);
  });

  it('render() after dispose() is a no-op', () => {
    const { gl, state } = fakeGL();
    const r = new GlassRenderer(fakeCanvas(gl), false);
    r.dispose();
    const d = state.draws;
    r.render(frame([panel(0)]));
    expect(state.draws).toBe(d);
  });
});

describe('more than MAX_PANELS per layer (G-04)', () => {
  it('draws every panel, in chunks that fit the shader arrays', () => {
    const { gl, state } = fakeGL();
    const r = new GlassRenderer(fakeCanvas(gl), false);
    const panels = Array.from({ length: 75 }, (_, i) => panel(i));
    r.render(frame(panels));
    expect(r.lastDraw.panels).toBe(75);
    expect(r.lastDraw.chunks).toBe(3);
    expect(r.lastDraw.split).toBe(false);
    expect(Math.max(...state.uniform4fvLens)).toBeLessThanOrEqual(MAX_PANELS * 4);
  });

  it('planChunks keeps groups whole and splits only oversized groups', () => {
    expect(planChunks([], 32)).toEqual([]);
    expect(planChunks([0, 0, 1, 1, 1, 2], 4)).toEqual([{ start: 0, end: 2, split: false }, { start: 2, end: 6, split: false }]);
    const big = [0, ...Array(10).fill(1), 2];
    expect(planChunks(big, 4)).toEqual([
      { start: 0, end: 1, split: false },
      { start: 1, end: 5, split: true }, { start: 5, end: 9, split: true }, { start: 9, end: 11, split: true },
      { start: 11, end: 12, split: false },
    ]);
    // every index covered exactly once, in order
    const g = Array.from({ length: 100 }, (_, i) => Math.floor(i / 7));
    const ch = planChunks(g, 32);
    expect(ch[0].start).toBe(0);
    for (let i = 1; i < ch.length; i++) expect(ch[i].start).toBe(ch[i - 1].end);
    expect(ch[ch.length - 1].end).toBe(100);
    expect(ch.every((c) => c.end - c.start <= 32)).toBe(true);
  });
});

describe('webgl2Supported', () => {
  beforeEach(() => _resetSupportCache());
  it('probes once and caches', () => {
    let made = 0;
    const { gl } = fakeGL();
    (globalThis as any).document = { createElement: () => { made++; return fakeCanvas(gl); } };
    expect(webgl2Supported()).toBe(true);
    expect(webgl2Supported()).toBe(true);
    expect(made).toBe(1);
    delete (globalThis as any).document;
  });
});
