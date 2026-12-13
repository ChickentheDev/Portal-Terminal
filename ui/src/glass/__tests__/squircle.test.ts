import { afterEach, describe, expect, it } from 'vitest';
import { cornerParams, squirclePath, resolveRadius, RADIUS, supportsCornerShape, _setCornerShapeSupport, effectiveSquircle, paintClipPath, PAINT_CLIP_OUTSET, nativeSquirclePath, cornerShapeValue } from '../squircle';
import { cornerInset, effectiveSmoothing, graphCurvature, sdRound, sdSquircle, squircleCorner } from '../sdf';

// curvature of a cubic Bezier at t=0 and t=1
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
function cubicEndCurvatures(P: [number, number][]) {
  const [p0, p1, p2, p3] = P;
  const k0 = (2 / 3) * Math.abs(cross(p1[0] - p0[0], p1[1] - p0[1], p2[0] - p1[0], p2[1] - p1[1])) / Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) ** 3;
  const k1 = (2 / 3) * Math.abs(cross(p2[0] - p1[0], p2[1] - p1[1], p3[0] - p2[0], p3[1] - p2[1])) / Math.hypot(p3[0] - p2[0], p3[1] - p2[1]) ** 3;
  return { k0, k1 };
}

describe('shader G2 corner SDF (sdSquircle)', () => {
  const rect: [number, number, number, number] = [0, 0, 200, 120];
  it('smoothing 0 is exactly the old circular SDF', () => {
    for (const [x, y] of [[3, 4], [-5, 60], [100, -2], [190, 110], [8, 8]]) {
      expect(sdSquircle(x, y, rect, 16, 0).d).toBeCloseTo(sdRound(x, y, rect, 16).d, 4);
    }
  });
  it('is zero on the straight edges and the corner curve', () => {
    expect(Math.abs(sdSquircle(100, 0, rect, 16).d)).toBeLessThan(1e-3);
    expect(Math.abs(sdSquircle(0, 60, rect, 16).d)).toBeLessThan(1e-3);
    const { R, n } = squircleCorner(16, 60);
    // a point on the superellipse corner (top-left), 45 degrees
    const t = R * Math.pow(0.5, 1 / n);
    expect(Math.abs(sdSquircle(R - t, R - t, rect, 16).d)).toBeLessThan(1e-3); // 1e-6 guard in pow()
  });
  it('has about the same visual corner depth as the circular corner', () => {
    const { R, n } = squircleCorner(16, 60, 0.6);
    const depthG2 = (R - R * Math.pow(0.5, 1 / n)) * Math.SQRT2;
    const depthG1 = (16 - 16 * Math.SQRT1_2) * Math.SQRT2;
    expect(Math.abs(depthG2 - depthG1) / depthG1).toBeLessThan(0.1);
  });
  it('G2: no curvature jump where the straight edge meets the corner', () => {
    const { R, n } = squircleCorner(16, 60, 0.6);
    const kG2 = graphCurvature((t) => cornerInset(t, R, n), 0.02);
    const kG1 = graphCurvature((t) => cornerInset(t, 16, 2), 0.02);
    expect(kG2).toBeLessThan(0.002);          // straight edge has 0: continuous
    expect(kG1).toBeCloseTo(1 / 16, 2);        // circle jumps 0 -> 1/r (G1 only)
    // and curvature grows smoothly from the join (no step anywhere along the corner)
    let prev = 0;
    for (let t = 0.05; t < R * 0.95; t += 0.05) {
      const k = graphCurvature((x) => cornerInset(x, R, n), t);
      expect(Math.abs(k - prev)).toBeLessThan(0.02);
      prev = k;
    }
  });
  it('gradient (refraction normal) turns smoothly through the corner', () => {
    let prev: number | null = null;
    for (let a = 0; a <= 90; a += 2) {
      const r = 30, rad = (a * Math.PI) / 180;
      const g = sdSquircle(30 - Math.cos(rad) * r, 30 - Math.sin(rad) * r, rect, 16);
      const ang = Math.atan2(g.gy, g.gx);
      if (prev !== null) expect(Math.abs(ang - prev)).toBeLessThan(0.25);
      prev = ang;
      expect(Math.hypot(g.gx, g.gy)).toBeCloseTo(1, 5);
    }
  });
});

describe('squirclePath (Figma-style smooth corners)', () => {
  it('starts each corner tangent to the edge with zero curvature (G2 join)', () => {
    for (const s of [0.3, 0.6, 1]) {
      const { a, b, c, d } = cornerParams(16, s, 50);
      const { k0 } = cubicEndCurvatures([[0, 0], [a, 0], [a + b, 0], [a + b + c, d]]);
      expect(k0).toBeCloseTo(0, 9);
    }
  });
  // Timmy N-11: 0.1.2 used Figma's b = (p-arc-c-d)/3 and had a 30-57% curvature step at the
  // cubic -> arc join (54.9% at s=0.3, 47.0% at 0.6, 29.5% at 1). 0.1.3 solves b so k(1) = 1/R.
  const innerStep = (r: number, s: number, budget: number) => {
    const { a, b, c, d, R } = cornerParams(r, s, budget);
    if (d === 0) return 0; // s = 0: plain circular arc, no cubic
    const { k1 } = cubicEndCurvatures([[0, 0], [a, 0], [a + b, 0], [a + b + c, d]]);
    return Math.abs(k1 - 1 / R) / (1 / R);
  };
  it('G2 at the inner cubic -> arc join too, for every smoothing 0..1 (N-11, dense sweep N-13)', () => {
    // N-13: dense sweep, s = 0, 0.01, ..., 1 (101 values) x 6 boxes, plus 1000 seeded random s
    const ss = Array.from({ length: 101 }, (_, i) => i / 100);
    let seed = 7; for (let i = 0; i < 1000; i++) { seed = (seed * 16807) % 2147483647; ss.push(seed / 2147483647); }
    for (const s of ss) {
      for (const [r, budget] of [[16, 50], [10, 20], [5, 40], [20, 21], [6, 100], [24, 30]]) {
        expect(innerStep(r, s, budget)).toBeLessThan(1e-6);
        const { a, b } = cornerParams(r, s, budget);
        expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('budget-limited corners: squirclePath (no preserveSmoothing, 0.1.3) is exact G2 for every s; the old preserveSmoothing mode is bounded', () => {
    const pills = [[999, 15], [999, 11], [999, 4], [12, 12], [10, 13]];
    const stepNoPreserve = (r: number, s: number, budget: number) => {
      const { a, b, c, d, R } = cornerParams(r, s, budget, false);
      if (d === 0) return 0;
      const { k1 } = cubicEndCurvatures([[0, 0], [a, 0], [a + b, 0], [a + b + c, d]]);
      return Math.abs(k1 - 1 / R) / (1 / R);
    };
    for (let i = 0; i <= 100; i++) for (const [r, budget] of pills) expect(stepNoPreserve(r, i / 100, budget)).toBeLessThan(1e-6);
    // cornerParams(..., preserveSmoothing = true), still exported: exact up to s = 0.8, then 0.8% / 2.2% / 5.2% at 0.85 / 0.9 / 1
    for (const s of [0.05, 0.3, 0.6, 0.8]) for (const [r, budget] of pills.slice(0, 4)) expect(innerStep(r, s, budget)).toBeLessThan(1e-6);
    for (const [s, bound] of [[0.85, 0.009], [0.9, 0.023], [1, 0.053]]) for (const [r, budget] of pills.slice(0, 4)) expect(innerStep(r, s, budget)).toBeLessThan(bound);
  });
  it('smoothing extends the corner along the edge by (1 + smoothing) * r', () => {
    expect(cornerParams(16, 0.6, 50).p).toBeCloseTo(25.6);
    expect(cornerParams(16, 0, 50).p).toBeCloseTo(16);
  });
  it('keeps smoothing on pills (preserveSmoothing) and never exceeds half the short side', () => {
    const p = cornerParams(999, 0.6, 15);
    expect(p.R).toBe(15);
    expect(p.p).toBeLessThanOrEqual(15 + 1e-9);
    expect(p.a).toBeGreaterThan(0);
    expect(p.a + p.b + p.c + p.arc).toBeLessThanOrEqual(15 + 1e-6);
  });
  it('emits a closed path with 4 arcs and 8 cubics', () => {
    const d = squirclePath(120, 40, 12, 0.6);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect((d.match(/a/g) ?? []).length).toBe(4);
    expect((d.match(/c/g) ?? []).length).toBe(8);
    expect(d).not.toMatch(/NaN|Infinity/);
  });
  it('degenerate inputs', () => {
    expect(squirclePath(0, 10, 4)).toBe('');
    expect(squirclePath(10, 10, 0)).toBe('M0 0H10V10H0Z');
  });
  it('radius tokens', () => {
    expect(resolveRadius('md')).toBe(RADIUS.md);
    expect(resolveRadius('var(--radius-lg)')).toBe(12);
    expect(resolveRadius('--radius-pill')).toBe(999);
    expect(resolveRadius(7)).toBe(7);
  });
});

describe('corner-shape detection', () => {
  afterEach(() => _setCornerShapeSupport(null));
  it('is false without CSS (node) and overridable for tests', () => {
    expect(supportsCornerShape()).toBe(false);
    _setCornerShapeSupport(true);
    expect(supportsCornerShape()).toBe(true);
  });
});

describe('native vs SVG squircle selection + paint clip (0.1.3, N-08)', () => {
  afterEach(() => _setCornerShapeSupport(null));
  it("'svg' always resolves to the SVG path; 'auto' follows corner-shape support", () => {
    _setCornerShapeSupport(true);
    expect(effectiveSquircle('auto')).toBe('native');
    expect(effectiveSquircle('svg')).toBe('svg');
    _setCornerShapeSupport(false);
    expect(effectiveSquircle('auto')).toBe('svg');
  });
  it('paint clip = outset rect + box + G2 shape (evenodd removes only the corner slivers)', () => {
    const d = paintClipPath(120, 40, 12, 0.6);
    const o = PAINT_CLIP_OUTSET;
    expect(d.startsWith(`M${-o} ${-o}H${120 + o}V${40 + o}H${-o}Z`)).toBe(true);
    expect(d).toContain('M0 0H120V40H0Z');
    expect(d.endsWith(squirclePath(120, 40, 12, 0.6))).toBe(true);
    expect((d.match(/M/g) ?? []).length).toBe(3);
    expect(o).toBeGreaterThan(40); // > the fallback drop shadow reach (0 10px 30px)
  });
});

describe('one corner model for shader, SVG and native (0.1.3)', () => {
  it('smoothing shrinks to fit: pills are stadiums everywhere', () => {
    expect(effectiveSmoothing(999, 15)).toBe(0);
    expect(effectiveSmoothing(10, 18.5)).toBeCloseTo(0.6);
    expect(effectiveSmoothing(9, 13)).toBeCloseTo(13 / 9 - 1);
    expect(squircleCorner(999, 15)).toEqual({ R: 15, n: 2 });
    for (const [x, y] of [[1, 1], [3, 20], [15, 0], [40, 2]]) expect(sdSquircle(x, y, [0, 0, 80, 30], 999).d).toBeCloseTo(sdRound(x, y, [0, 0, 80, 30], 15).d, 4);
    const pill = squirclePath(80, 30, 999, 0.6);
    expect(pill).toContain('a15 15 0 0 1'); // plain arcs: circle ends
  });
  it('native corner-shape value tracks the smoothing', () => {
    expect(cornerShapeValue(0)).toBe('round');
    expect(['squircle', 'superellipse(1.807)']).toContain(cornerShapeValue(0.6));
  });
  it('native clip path lies on the CSS superellipse', () => {
    const d = nativeSquirclePath(100, 40, 16, 0, 12, 2); // n = 2: circle of radius 16
    const pts = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
    const tl = pts.filter(([x, y]) => x <= 16 && y <= 16);
    for (const [x, y] of tl) expect(Math.hypot(x - 16, y - 16)).toBeCloseTo(16, 2);
    expect(pts.length).toBe(4 * 13);
  });
});
