// CPU reference of the SDF math in GLASS_FS (shaders.ts). Kept in sync by hand and
// covered by unit tests; useful for hit-testing and for reasoning about merge shapes.

export type Rect = [number, number, number, number]; // x, y, w, h (css px)

/** Signed distance to a rounded rect (negative inside) and its outward gradient. Mirrors sdRound() in GLSL. */
export function sdRound(px: number, py: number, rect: Rect, radius: number): { d: number; gx: number; gy: number } {
  const bx = rect[2] * 0.5, by = rect[3] * 0.5;
  const cx = rect[0] + bx, cy = rect[1] + by;
  const r = Math.min(radius, Math.min(bx, by));
  const q0x = px - cx, q0y = py - cy;
  const sx = q0x < 0 ? -1 : 1, sy = q0y < 0 ? -1 : 1;
  const qx = Math.abs(q0x) - bx + r, qy = Math.abs(q0y) - by + r;
  const mx = Math.max(qx, 0), my = Math.max(qy, 0);
  const d = Math.hypot(mx, my) + Math.min(Math.max(qx, qy), 0) - r;
  let gx: number, gy: number;
  if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); gx = qx / l; gy = qy / l; }
  else if (qx > qy) { gx = 1; gy = 0; } else { gx = 0; gy = 1; }
  return { d, gx: gx * sx, gy: gy * sy };
}

/** Polynomial smooth union (metaball merge) of two distances with radius k. Mirrors the GLSL loop body. */
export function smoothUnion(a: number, b: number, k: number): number {
  k = Math.max(k, 0.001);
  const h = Math.min(Math.max(0.5 + 0.5 * (b - a) / k, 0), 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

/**
 * Tint coverage constants, shared by this file and the GLSL (shaders.ts interpolates them), so the
 * TS mirror and the shader cannot drift (Timmy N-14). Glass tints cover `base`·alpha of the body;
 * alpha above `rampStart` ramps to a solid fill (alpha 1 = exactly the tint colour).
 */
export const TINT_COVERAGE = { base: 0.6, rampStart: 0.75, fresnel: 0.5 } as const;

/** How much of the tint colour covers the glass body (mirrors the shader; rim adds fresnel on top). */
export function tintCoverage(alpha: number, fres = 0): number {
  const { base, rampStart, fresnel } = TINT_COVERAGE;
  const t = Math.min(Math.max((alpha - rampStart) / (1 - rampStart), 0), 1);
  const cov = base + (1 - base) * t * t * (3 - 2 * t);
  return Math.min(Math.max(alpha * (cov + fresnel * fres), 0), 1);
}
/** Lift the shader adds to every glass body (rc += 0.018 at rest). */
export const GLASS_BODY_LIFT = 0.018;

/** Default corner smoothing (Figma "corner smoothing" 60%, iOS-like). */
export const DEFAULT_CORNER_SMOOTHING = 0.6;

/**
 * Smoothing that fits: the corner extent r·(1+s) may not exceed half the short side, so smoothing
 * shrinks when there is no room, down to 0 (circle) for pills. Shared by the shader, the SVG path
 * (Figma construction without preserveSmoothing) and the native corner-shape path (0.1.3), so a pill
 * is a stadium in all three (0.1.2: the shader and native CSS drew pills as squircles, SVG as circles).
 */
export function effectiveSmoothing(radius: number, halfMin: number, smoothing = DEFAULT_CORNER_SMOOTHING): number {
  const s = Math.min(Math.max(smoothing, 0), 1);
  if (radius <= 0) return s;
  return Math.min(Math.max(halfMin / radius - 1, 0), s);
}

/** Superellipse exponent for a smoothing (shader + native corner-shape: superellipse(log2 n)). */
export const squircleExponent = (s: number) => 2 + 2.5 * s;

/** Superellipse corner parameters used by the shader: extent R and exponent n. */
export function squircleCorner(radius: number, halfMin: number, smoothing = DEFAULT_CORNER_SMOOTHING): { R: number; n: number } {
  const s = effectiveSmoothing(radius, halfMin, smoothing);
  return { R: Math.max(0, Math.min(radius * (1 + s), halfMin)), n: squircleExponent(s) };
}

/**
 * G2 rounded rect SDF (CPU mirror of sdSquircle() in GLSL): superellipse corners.
 * Approximate distance (p-norm) off the boundary, exact zero set, smooth gradient.
 */
export function sdSquircle(px: number, py: number, rect: Rect, radius: number, smoothing = DEFAULT_CORNER_SMOOTHING): { d: number; gx: number; gy: number } {
  const bx = rect[2] * 0.5, by = rect[3] * 0.5;
  const cx = rect[0] + bx, cy = rect[1] + by;
  const { R, n } = squircleCorner(radius, Math.min(bx, by), smoothing);
  const q0x = px - cx, q0y = py - cy;
  const sx = q0x < 0 ? -1 : 1, sy = q0y < 0 ? -1 : 1;
  const qx = Math.abs(q0x) - bx + R, qy = Math.abs(q0y) - by + R;
  const Rs = Math.max(R, 1e-3);
  const mx = Math.max(qx, 0) / Rs + 1e-6, my = Math.max(qy, 0) / Rs + 1e-6;
  const ln = Math.pow(mx ** n + my ** n, 1 / n);
  const d = ln * R + Math.min(Math.max(qx, qy), 0) - R;
  let gx: number, gy: number;
  if (qx > 0 && qy > 0) { const ax = mx ** (n - 1), ay = my ** (n - 1), l = Math.hypot(ax, ay); gx = ax / l; gy = ay / l; }
  else if (qx > qy) { gx = 1; gy = 0; } else { gx = 0; gy = 1; }
  return { d, gx: gx * sx, gy: gy * sy };
}

/**
 * The corner boundary as a graph: distance `t` along the edge from the join
 * (t = 0 where the straight edge ends, t = R at the corner tip side) -> how far the
 * curve has pulled in from the straight edge. Superellipse: inset(t) = R - (R^n - t^n)^(1/n).
 */
export function cornerInset(t: number, R: number, n: number): number {
  const tt = Math.min(Math.max(t, 0), R);
  return R - Math.pow(Math.max(R ** n - tt ** n, 0), 1 / n);
}

/** Curvature of a graph y(t) by central differences. */
export function graphCurvature(f: (t: number) => number, t: number, h = 1e-3): number {
  const y0 = f(t - h), y1 = f(t), y2 = f(t + h);
  const d1 = (y2 - y0) / (2 * h), d2 = (y2 - 2 * y1 + y0) / (h * h);
  return Math.abs(d2) / Math.pow(1 + d1 * d1, 1.5);
}
