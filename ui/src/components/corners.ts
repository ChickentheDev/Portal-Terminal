// Corner tokens (Brad): aliases of the canonical glass squircle tokens (portal-glass 0.1.2,
// ui/src/glass/squircle.ts). Glass panels get G2 corners in the shader (and in the DOM fallback via
// useSquircle); plain DOM elements get them from SquircleDom.tsx. Smoothing 0.6 comes from the
// GlassProvider (--corner-smoothing). Do not hard-code radii: pick a token.
import { RADIUS, type RadiusToken } from '../glass';

export { RADIUS };
export type { RadiusToken };
/** px radius for a GlassPanel `radius` prop. */
export const corner = (t: RadiusToken): number => RADIUS[t];
