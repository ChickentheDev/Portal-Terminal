// Automatic performance fallback for glass: 'auto' mode (the default).
//
// There is no real-GPU testing for Portal Terminal, so glass has to protect
// itself: if frames come out slow on the user's machine, we drop to the plain
// tint fallback (no WebGL) for the rest of the session.
//
// Only back-to-back frames are sampled (the loop is idle most of the time, and an
// idle gap is not a slow frame). Three triggers:
//   probe:     at startup the provider renders `probeFrames` frames back to back;
//              if their MEDIAN interval is over the threshold -> fallback
//   sustained: rolling window of `window` intervals, AVERAGE over threshold -> fallback
//   dropped:   `droppedLimit` or more intervals in the window longer than
//              max(2 * threshold, 50 ms) -> fallback (repeated hitches)

export interface PerfVerdict { trigger: 'probe' | 'sustained' | 'dropped'; avgMs: number; medianMs: number; samples: number }

export interface PerfOptions {
  /** Frame-interval budget in ms. Default 20 (= under 50 fps). */
  thresholdMs?: number;
  probeFrames?: number;
  window?: number;
  droppedLimit?: number;
}

export const DEFAULT_PERF_THRESHOLD_MS = 20;

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class PerfMonitor {
  thresholdMs: number;
  readonly probeFrames: number;
  readonly window: number;
  readonly droppedLimit: number;
  private probe: number[] = [];
  private win: number[] = [];
  probing = true;

  constructor(o: PerfOptions = {}) {
    this.thresholdMs = o.thresholdMs ?? DEFAULT_PERF_THRESHOLD_MS;
    this.probeFrames = o.probeFrames ?? 8;
    this.window = o.window ?? 30;
    this.droppedLimit = o.droppedLimit ?? 10;
  }

  /** Average of the current window (or probe) in ms. */
  get avgMs() { const a = this.win.length ? this.win : this.probe; return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

  /** Feed one back-to-back frame interval in ms. Returns a verdict when glass should fall back. */
  sample(ms: number): PerfVerdict | null {
    if (!(ms > 0) || !Number.isFinite(ms)) return null;
    if (this.probing) {
      this.probe.push(ms);
      if (this.probe.length >= this.probeFrames) {
        this.probing = false;
        const med = median(this.probe);
        if (med > this.thresholdMs) return { trigger: 'probe', avgMs: this.avgMs, medianMs: med, samples: this.probe.length };
      }
      return null;
    }
    this.win.push(ms);
    if (this.win.length > this.window) this.win.shift();
    const dropAt = Math.max(2 * this.thresholdMs, 50);
    const dropped = this.win.filter((x) => x > dropAt).length;
    if (dropped >= this.droppedLimit) return { trigger: 'dropped', avgMs: this.avgMs, medianMs: median(this.win), samples: this.win.length };
    if (this.win.length >= this.window && this.avgMs > this.thresholdMs) return { trigger: 'sustained', avgMs: this.avgMs, medianMs: median(this.win), samples: this.win.length };
    return null;
  }

  /** Forget the rolling window (e.g. tab was hidden). Keeps the probe result. */
  resetWindow() { this.win = []; }
}
