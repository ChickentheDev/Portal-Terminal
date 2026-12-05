/** Critically-tunable damped spring, integrated with fixed sub-steps. */
export class Spring {
  value: number;
  velocity = 0;
  target: number;
  constructor(v: number, public stiffness = 420, public damping = 28, public mass = 1) {
    this.value = v; this.target = v;
  }
  /** Advance by dt seconds. Returns true while still moving. */
  step(dt: number, snap = false): boolean {
    if (snap) { this.value = this.target; this.velocity = 0; return false; }
    const h = 1 / 240;
    let t = Math.min(dt, 0.064);
    while (t > 1e-6) {
      const s = Math.min(h, t);
      const f = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
      this.velocity += (f / this.mass) * s;
      this.value += this.velocity * s;
      t -= s;
    }
    const moving = Math.abs(this.velocity) > 1e-3 || Math.abs(this.value - this.target) > 1e-3;
    if (!moving) { this.value = this.target; this.velocity = 0; }
    return moving;
  }
}

export function parseColor(c: string | undefined, fallback: [number, number, number, number]): [number, number, number, number] {
  if (!c) return fallback;
  const s = c.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    const n = parseInt(h, 16);
    if (h.length === 6) return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, fallback[3]];
    if (h.length === 8) return [((n >>> 24) & 255) / 255, ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : fallback[3]];
  }
  return fallback;
}
