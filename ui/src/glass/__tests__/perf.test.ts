import { describe, expect, it } from 'vitest';
import { PerfMonitor } from '../perf';

const feed = (m: PerfMonitor, ms: number, n: number) => { for (let i = 0; i < n; i++) { const v = m.sample(ms); if (v) return v; } return null; };

describe('PerfMonitor (auto performance fallback)', () => {
  it('fast machine: probe and sustained 60 fps never fall back', () => {
    const m = new PerfMonitor();
    expect(feed(m, 16.7, 500)).toBeNull();
    expect(m.avgMs).toBeCloseTo(16.7);
  });
  it('slow machine: the startup probe falls back after 8 frames', () => {
    const m = new PerfMonitor();
    const v = feed(m, 150, 100); // SwiftShader-like frame times
    expect(v?.trigger).toBe('probe');
    expect(v?.samples).toBe(8);
  });
  it('probe uses the median, so one startup hitch does not trigger it', () => {
    const m = new PerfMonitor();
    expect(m.sample(400)).toBeNull();
    expect(feed(m, 16, 7)).toBeNull();
    expect(m.probing).toBe(false);
  });
  it('sustained slowness after a good probe falls back (average over the window)', () => {
    const m = new PerfMonitor({ thresholdMs: 20 });
    expect(feed(m, 16, 8)).toBeNull();
    const v = feed(m, 24, 100);
    expect(v?.trigger).toBe('sustained');
    expect(v?.samples).toBe(30);
  });
  it('repeated dropped frames fall back even when the average looks fine', () => {
    const m = new PerfMonitor({ thresholdMs: 20, window: 60 });
    feed(m, 16, 8);
    let v = null;
    for (let i = 0; i < 200 && !v; i++) v = m.sample(i % 4 === 0 ? 70 : 10);
    expect(v?.trigger).toBe('dropped');
  });
  it('threshold is configurable (test hook / perfThresholdMs)', () => {
    const m = new PerfMonitor({ thresholdMs: 1000 });
    expect(feed(m, 150, 200)).toBeNull();
    const m2 = new PerfMonitor({ thresholdMs: 5 });
    expect(feed(m2, 8, 8)?.trigger).toBe('probe');
  });
  it('ignores junk samples', () => {
    const m = new PerfMonitor();
    expect(m.sample(NaN)).toBeNull();
    expect(m.sample(-1)).toBeNull();
    expect(m.sample(Infinity)).toBeNull();
  });
});
