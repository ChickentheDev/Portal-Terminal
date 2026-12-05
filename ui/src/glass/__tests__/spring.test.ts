import { describe, expect, it } from 'vitest';
import { Spring, parseColor } from '../spring';

describe('Spring', () => {
  it('settles exactly on its target', () => {
    const s = new Spring(0, 420, 28);
    s.target = 100;
    let moving = true, steps = 0;
    while (moving && steps < 1000) { moving = s.step(1 / 60); steps++; }
    expect(moving).toBe(false);
    expect(s.value).toBe(100);
    expect(s.velocity).toBe(0);
    expect(steps).toBeLessThan(120); // under 2 s of animation
  });
  it('snaps when asked (reduced motion)', () => {
    const s = new Spring(0);
    s.target = 5;
    expect(s.step(1 / 60, true)).toBe(false);
    expect(s.value).toBe(5);
  });
  it('clamps huge dt (a long idle gap does not explode)', () => {
    const s = new Spring(0, 420, 28);
    s.target = 1;
    s.step(30);
    expect(Number.isFinite(s.value)).toBe(true);
    expect(Math.abs(s.value)).toBeLessThan(2);
  });
  it('is frame-rate independent (fixed sub-steps)', () => {
    const a = new Spring(0), b = new Spring(0);
    a.target = b.target = 10;
    for (let i = 0; i < 30; i++) a.step(1 / 30);
    for (let i = 0; i < 60; i++) b.step(1 / 60);
    expect(a.value).toBeCloseTo(b.value, 3);
  });
});

describe('parseColor', () => {
  it('parses hex and rgba', () => {
    expect(parseColor('#fff', [0, 0, 0, 0.5])).toEqual([1, 1, 1, 0.5]);
    expect(parseColor('#00000080', [0, 0, 0, 1])[3]).toBeCloseTo(0.502, 2);
    expect(parseColor('rgba(255, 0, 0, 0.25)', [0, 0, 0, 1])).toEqual([1, 0, 0, 0.25]);
    expect(parseColor('nonsense', [0.1, 0.2, 0.3, 0.4])).toEqual([0.1, 0.2, 0.3, 0.4]);
  });
});
