import { BACKDROP_FS, BLIT_FS, BLIT_VS, COPY_FS, FULLSCREEN_VS, GLASS_FS, GLASS_VS, MAX_PANELS } from './shaders';

export interface PanelGPU {
  rect: [number, number, number, number]; // css px
  radius: number;
  merge: number;
  group: number;
  bezel: number;
  tint: [number, number, number, number];
  refraction: number;
  chroma: number;
  frost: number;
  opacity: number;
  lift: number;
  press: number;
  specular: number;
  shadow: number;
}

export interface SourceGPU {
  canvas: HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
  rect: [number, number, number, number];
  alpha: number;
  dirty: boolean;
  key: object;
}

export interface BackdropGPU {
  mode: 'solid' | 'aurora' | 'wallpaper';
  image?: TexImageSource | null;
  imageSize?: [number, number];
  accent: [number, number, number];
  base: [number, number, number];
}

type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

function compile(gl: WebGL2RenderingContext, vs: string, fs: string, names: string[]): Prog {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram()!;
  const v = mk(gl.VERTEX_SHADER, vs), f = mk(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  // shaders are no longer needed once linked
  gl.detachShader(p, v); gl.detachShader(p, f); gl.deleteShader(v); gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Program link failed: ' + gl.getProgramInfoLog(p));
  const u: Prog['u'] = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

export interface Chunk { start: number; end: number; split: boolean }

/**
 * Split a back-to-front panel list (groups contiguous) into draw chunks of at
 * most `max` panels, keeping each group whole when it fits. A single group
 * larger than `max` is split (`split: true`): its pieces still draw, but the
 * smooth-union merge does not bridge between pieces.
 */
export function planChunks(groups: ArrayLike<number>, max: number): Chunk[] {
  const out: Chunk[] = [];
  const n = groups.length;
  let cs = 0; // current chunk start
  for (let g0 = 0; g0 < n;) {
    let g1 = g0 + 1;
    while (g1 < n && groups[g1] === groups[g0]) g1++;
    const size = g1 - g0;
    if (size > max) {
      if (g0 > cs) out.push({ start: cs, end: g0, split: false });
      for (let s = g0; s < g1; s += max) out.push({ start: s, end: Math.min(g1, s + max), split: true });
      cs = g1;
    } else if (g1 - cs > max) {
      out.push({ start: cs, end: g0, split: false });
      cs = g0;
    }
    g0 = g1;
  }
  if (cs < n) out.push({ start: cs, end: n, split: false });
  return out;
}

let warnedSplit = false;

/**
 * One renderer per glass layer canvas.
 *  layer 0: backdrop -> FBO A -> glass(layer 0) to screen (opaque)
 *  layer n: backdrop -> A -> glass(lower layers) + sources -> B -> glass(layer n) to screen (transparent outside)
 */
export class GlassRenderer {
  readonly gl: WebGL2RenderingContext;
  private back: Prog;
  private glass: Prog;
  private blit: Prog;
  private copy: Prog;
  private A: Target | null = null;
  private B: Target | null = null;
  private wallTex: WebGLTexture | null = null;
  private wallSrc: unknown = null;
  private srcTex = new Map<object, WebGLTexture>();
  private srcSeen = new Set<object>();
  private vao: WebGLVertexArrayObject;
  private disposed = false;
  /** Corner smoothing 0..1 for the G2 SDF (0 = circular corners). */
  cornerSmoothing = 0.6;
  /** What the last render drew (for stats and tests). */
  lastDraw = { panels: 0, chunks: 0, split: false };
  private f32 = {
    rect: new Float32Array(MAX_PANELS * 4),
    shape: new Float32Array(MAX_PANELS * 4),
    tint: new Float32Array(MAX_PANELS * 4),
    fx: new Float32Array(MAX_PANELS * 4),
    anim: new Float32Array(MAX_PANELS * 4),
  };
  readonly rendererName: string;

  constructor(readonly canvas: HTMLCanvasElement, readonly transparent: boolean) {
    const gl = canvas.getContext('webgl2', {
      alpha: transparent,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    // Never build on a lost context (e.g. a canvas whose context was lost and not restored).
    if (gl.isContextLost()) throw new Error('WebGL2 context is lost');
    this.gl = gl;
    this.vao = gl.createVertexArray()!;
    this.back = compile(gl, FULLSCREEN_VS, BACKDROP_FS, ['uRes', 'uDpr', 'uTime', 'uMode', 'uWall', 'uWallSize', 'uAccent', 'uBase']);
    this.glass = compile(gl, GLASS_VS, GLASS_FS, ['uScene', 'uRes', 'uSize', 'uDpr', 'uQuad', 'uStart', 'uCount', 'uLight', 'uRect', 'uShape', 'uTint', 'uFx', 'uAnim', 'uSmooth']);
    this.copy = compile(gl, FULLSCREEN_VS, COPY_FS, ['uScene', 'uSize']);
    this.blit = compile(gl, BLIT_VS, BLIT_FS, ['uRect', 'uRes', 'uTex', 'uAlpha']);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.rendererName = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }

  private target(t: Target | null, w: number, h: number): Target {
    const gl = this.gl;
    if (t && t.w === w && t.h === h) return t;
    if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const levels = Math.max(1, Math.floor(Math.log2(Math.max(w, h))) + 1);
    gl.texStorage2D(gl.TEXTURE_2D, Math.min(levels, 6), gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fb, tex, w, h };
  }

  private uploadTex(tex: WebGLTexture, src: TexImageSource) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  private newTex(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private drawBackdrop(t: Target, css: [number, number], dpr: number, time: number, bd: BackdropGPU) {
    const gl = this.gl, { p, u } = this.back;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.w, t.h);
    gl.useProgram(p);
    gl.uniform2f(u.uRes, css[0], css[1]);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uTime, time);
    gl.uniform3fv(u.uAccent, bd.accent);
    gl.uniform3fv(u.uBase, bd.base);
    let mode = bd.mode === 'solid' ? 2 : 0;
    // Always bind something that is NOT the render target on unit 0, otherwise the
    // unused wallpaper sampler aliases the FBO texture (feedback loop).
    gl.activeTexture(gl.TEXTURE0);
    if (!this.wallTex) { this.wallTex = this.newTex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
    gl.bindTexture(gl.TEXTURE_2D, this.wallTex);
    gl.uniform1i(u.uWall, 0);
    if (bd.mode === 'wallpaper' && bd.image) {
      if (this.wallSrc !== bd.image) { this.uploadTex(this.wallTex, bd.image); this.wallSrc = bd.image; }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.wallTex);
      gl.uniform1i(u.uWall, 0);
      gl.uniform2f(u.uWallSize, bd.imageSize?.[0] ?? 1, bd.imageSize?.[1] ?? 1);
      mode = 1;
    }
    gl.uniform1i(u.uMode, mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private drawGlass(scene: Target, out: Target | null, css: [number, number], dpr: number, panels: PanelGPU[], transparentOutside: boolean, light: [number, number]) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    const W = out ? out.w : this.canvas.width, H = out ? out.h : this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, W, H);
    if (transparentOutside) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else {
      gl.useProgram(this.copy.p);
      gl.uniform1i(this.copy.u.uScene, 0);
      gl.uniform2f(this.copy.u.uSize, W, H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const total = panels.length;
    if (total === 0) return;

    const { p, u } = this.glass;
    gl.useProgram(p);
    gl.uniform2f(u.uRes, css[0], css[1]);
    gl.uniform2f(u.uSize, W, H);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform2f(u.uLight, light[0], light[1]);
    gl.uniform1f(u.uSmooth, this.cornerSmoothing);
    gl.uniform1i(u.uScene, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const groups = panels.map((q) => q.group);
    const chunks = planChunks(groups, MAX_PANELS);
    const f = this.f32;
    let split = false;
    // The shader holds MAX_PANELS panels per draw, so long lists are drawn in
    // chunks. Order is preserved (chunks are back to front), so nothing is lost.
    for (const ch of chunks) {
      const n = ch.end - ch.start;
      split ||= ch.split;
      for (let i = 0; i < n; i++) {
        const q = panels[ch.start + i], o = i * 4;
        f.rect.set(q.rect, o);
        f.shape[o] = q.radius; f.shape[o + 1] = q.merge; f.shape[o + 2] = q.group; f.shape[o + 3] = q.bezel;
        f.tint.set(q.tint, o);
        f.fx[o] = q.refraction; f.fx[o + 1] = q.chroma; f.fx[o + 2] = q.frost; f.fx[o + 3] = q.opacity;
        f.anim[o] = q.lift; f.anim[o + 1] = q.press; f.anim[o + 2] = q.specular; f.anim[o + 3] = q.shadow;
      }
      gl.uniform4fv(u.uRect, f.rect.subarray(0, n * 4));
      gl.uniform4fv(u.uShape, f.shape.subarray(0, n * 4));
      gl.uniform4fv(u.uTint, f.tint.subarray(0, n * 4));
      gl.uniform4fv(u.uFx, f.fx.subarray(0, n * 4));
      gl.uniform4fv(u.uAnim, f.anim.subarray(0, n * 4));
      // one bounding quad per group (groups contiguous, back to front)
      for (let s0 = 0; s0 < n;) {
        let s1 = s0 + 1;
        while (s1 < n && panels[ch.start + s1].group === panels[ch.start + s0].group) s1++;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, m = 0;
        for (let i = s0; i < s1; i++) {
          const r = panels[ch.start + i].rect;
          x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]);
          m = Math.max(m, panels[ch.start + i].merge);
        }
        const pad = m * 0.5 + 40; // merge bridges + shadow reach
        gl.uniform4f(u.uQuad, x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad);
        gl.uniform1i(u.uStart, s0);
        gl.uniform1i(u.uCount, s1 - s0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        s0 = s1;
      }
    }
    gl.disable(gl.BLEND);
    if (split && !warnedSplit) {
      warnedSplit = true;
      console.warn(`[portal-glass] a merge group has more than ${MAX_PANELS} panels; it is drawn in pieces and will not merge across them`);
    }
    this.lastDraw.panels += total;
    this.lastDraw.chunks += chunks.length;
    this.lastDraw.split ||= split;
  }

  private drawSources(t: Target, css: [number, number], sources: SourceGPU[]) {
    if (!sources.length) return;
    const gl = this.gl, { p, u } = this.blit;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.w, t.h);
    gl.useProgram(p);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(u.uRes, css[0], css[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uTex, 0);
    for (const s of sources) {
      if (s.rect[2] < 1 || s.rect[3] < 1) continue;
      this.srcSeen.add(s.key);
      let tex = this.srcTex.get(s.key);
      if (!tex) { tex = this.newTex(); this.srcTex.set(s.key, tex); s.dirty = true; }
      if (s.dirty) this.uploadTex(tex, s.canvas as TexImageSource);
      else gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform4f(u.uRect, s.rect[0], s.rect[1], s.rect[2], s.rect[3]);
      gl.uniform1f(u.uAlpha, s.alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.disable(gl.BLEND);
  }

  /** Render one frame of this layer. */
  render(opts: {
    css: [number, number]; dpr: number; time: number; backdrop: BackdropGPU; light: [number, number];
    lower: PanelGPU[]; own: PanelGPU[]; sources: SourceGPU[];
    /** Already-rendered lower layer canvas (same frame). Re-used instead of re-rendering it here. */
    lowerCanvas?: HTMLCanvasElement | null;
  }) {
    const gl = this.gl;
    if (this.disposed) return;
    this.lastDraw = { panels: 0, chunks: 0, split: false };
    this.srcSeen.clear();
    const w = Math.max(1, Math.round(opts.css[0] * opts.dpr)), h = Math.max(1, Math.round(opts.css[1] * opts.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.bindVertexArray(this.vao);
    const reuse = this.transparent && !!opts.lowerCanvas && opts.lowerCanvas.width === w && opts.lowerCanvas.height === h;
    if (!reuse) {
      this.A = this.target(this.A, w, h);
      this.drawBackdrop(this.A, opts.css, opts.dpr, opts.time, opts.backdrop);
    }
    if (!this.transparent) {
      this.drawGlass(this.A!, null, opts.css, opts.dpr, opts.own, false, opts.light);
      return;
    }
    this.B = this.target(this.B, w, h);
    if (opts.lowerCanvas && opts.lowerCanvas.width === w && opts.lowerCanvas.height === h) {
      // Cheapest path: copy the base layer canvas this frame produced (cross-context upload).
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.B.fb);
      gl.viewport(0, 0, w, h);
      this.drawSources(this.B, opts.css, [{ canvas: opts.lowerCanvas, rect: [0, 0, opts.css[0], opts.css[1]], alpha: 1, dirty: true, key: this }]);
    } else {
      this.drawGlass(this.A!, this.B, opts.css, opts.dpr, opts.lower, false, opts.light);
    }
    this.drawSources(this.B, opts.css, opts.sources);
    this.drawGlass(this.B, null, opts.css, opts.dpr, opts.own, true, opts.light);
    // drop textures of sources that went away
    for (const [k, t] of this.srcTex) if (!this.srcSeen.has(k)) { gl.deleteTexture(t); this.srcTex.delete(k); }
  }

  clear() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private px = new Uint8Array(4);
  /** Block until the GPU has finished this frame (a 1-pixel readback; gl.finish() does not block in Chrome). */
  finish() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
  }

  /**
   * Free every GL object this renderer created. Deliberately does NOT call
   * WEBGL_lose_context.loseContext(): React (StrictMode, HMR, remounts) can hand
   * the same <canvas> to a new renderer, and getContext() then returns the same
   * context object. A lost context cannot compile shaders, so losing it here
   * broke `npm run dev` (G-01). The context itself is freed when the canvas is
   * garbage collected.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (gl.isContextLost()) return; // nothing to free; everything is gone already
    for (const t of [this.A, this.B]) if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    this.A = this.B = null;
    if (this.wallTex) gl.deleteTexture(this.wallTex);
    this.wallTex = null;
    for (const t of this.srcTex.values()) gl.deleteTexture(t);
    this.srcTex.clear();
    for (const pr of [this.back, this.glass, this.blit, this.copy]) gl.deleteProgram(pr.p);
    gl.deleteVertexArray(this.vao);
  }

  get isDisposed() { return this.disposed; }
}

let supportCache: boolean | null = null;
/** WebGL2 support probe. Cached: creates at most one throwaway context per page. */
export function webgl2Supported(): boolean {
  if (supportCache !== null) return supportCache;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    supportCache = !!gl;
    // The probe canvas is never reused, so releasing its context right away is safe.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { supportCache = false; }
  return supportCache;
}

/** Test hook. */
export function _resetSupportCache() { supportCache = null; warnedSplit = false; }
