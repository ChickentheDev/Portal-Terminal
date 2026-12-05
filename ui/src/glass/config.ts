// Glass on/off/auto setting, fallback reasons, and test overrides.

/** User-facing setting. 'auto' (default) = WebGL2 glass with the automatic performance fallback. */
export type GlassSetting = 'on' | 'off' | 'auto';
/** Why glass is in the plain tint fallback. */
export type FallbackReason = 'perf' | 'context-lost' | 'no-webgl2' | 'user';
export type Failure = null | 'init' | 'lost' | 'perf';

export interface GlassOverrides { glass?: GlassSetting; perfThresholdMs?: number }

/**
 * Test overrides, highest priority first:
 *   URL  ?glass=on|off|fallback|auto   ?glassThreshold=NN
 *   window.__portalGlassOverrides = { glass, perfThresholdMs }   (set before the provider mounts)
 */
export function readOverrides(search: string | undefined, win?: { __portalGlassOverrides?: GlassOverrides }): GlassOverrides {
  const out: GlassOverrides = { ...(win?.__portalGlassOverrides ?? {}) };
  const q = new URLSearchParams(search ?? '');
  const g = q.get('glass')?.toLowerCase();
  if (g === 'on' || g === 'auto') out.glass = g;
  else if (g === 'off' || g === 'fallback') out.glass = 'off';
  const t = Number(q.get('glassThreshold'));
  if (q.has('glassThreshold') && Number.isFinite(t) && t > 0) out.perfThresholdMs = t;
  return out;
}

/** The single source of truth for the rendering mode. */
export function resolveMode(o: { supported: boolean; setting: GlassSetting; failure: Failure }): { mode: 'webgl2' | 'fallback'; reason: FallbackReason | null } {
  let reason: FallbackReason | null = null;
  if (!o.supported) reason = 'no-webgl2';
  else if (o.setting === 'off') reason = 'user';
  else if (o.failure === 'init') reason = 'no-webgl2';
  else if (o.failure === 'lost') reason = 'context-lost';
  else if (o.failure === 'perf') reason = o.setting === 'on' ? null : 'perf'; // 'on' ignores the perf fallback
  return { mode: reason ? 'fallback' : 'webgl2', reason };
}
