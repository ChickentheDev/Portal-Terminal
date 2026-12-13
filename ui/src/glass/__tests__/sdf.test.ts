import { describe, expect, it } from 'vitest';
import { sdRound, smoothUnion, type Rect } from '../sdf';

const R: Rect = [0, 0, 100, 60];

describe('sdRound (CPU mirror of the GLSL SDF)', () => {
  it('is negative inside, zero on the edge, positive outside', () => {
    expect(sdRound(50, 30, R, 10).d).toBeCloseTo(-30); // center: distance to the nearest (top/bottom) edge
    expect(sdRound(50, 0, R, 10).d).toBeCloseTo(0);
    expect(sdRound(50, -5, R, 10).d).toBeCloseTo(5);
    expect(sdRound(110, 30, R, 10).d).toBeCloseTo(10);
  });
  it('rounds the corners with the given radius', () => {
    // exact corner point of the box lies outside the rounded shape by r*(sqrt2-1)
    expect(sdRound(0, 0, R, 10).d).toBeCloseTo(10 * (Math.SQRT2 - 1), 5);
    // and the arc point at 45 degrees is on the surface
    const c = 10 - 10 / Math.SQRT2;
    expect(sdRound(c, c, R, 10).d).toBeCloseTo(0, 5);
  });
  it('clamps the radius to half the short side (pill)', () => {
    expect(sdRound(0, 30, R, 999).d).toBeCloseTo(0, 5);
  });
  it('returns a unit outward gradient', () => {
    const top = sdRound(50, -3, R, 10);
    expect([top.gx, top.gy]).toEqual([0, -1]);
    const right = sdRound(103, 30, R, 10);
    expect([right.gx, right.gy]).toEqual([1, 0]);
    const corner = sdRound(-5, -5, R, 10);
    expect(Math.hypot(corner.gx, corner.gy)).toBeCloseTo(1);
    expect(corner.gx).toBeLessThan(0);
    expect(corner.gy).toBeLessThan(0);
  });
});

describe('smoothUnion (metaball merge)', () => {
  it('equals min() when shapes are far apart', () => {
    expect(smoothUnion(50, 5, 10)).toBeCloseTo(5);
    expect(smoothUnion(5, 50, 10)).toBeCloseTo(5);
  });
  it('bridges the gap (goes below min) when shapes are close', () => {
    expect(smoothUnion(4, 4, 10)).toBeLessThan(4);
    expect(smoothUnion(4, 4, 10)).toBeCloseTo(4 - 10 * 0.25);
  });
  it('is symmetric and k=0 degrades to min', () => {
    expect(smoothUnion(3, 7, 6)).toBeCloseTo(smoothUnion(7, 3, 6));
    expect(smoothUnion(3, 7, 0)).toBeCloseTo(3, 2);
  });
});
