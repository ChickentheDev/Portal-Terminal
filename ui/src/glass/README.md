# ui/src/glass

Verbatim copy of the canonical Liquid Glass library, `/workspace/portal-glass/src/glass` @ `e991481`
(0.1.5-proto: same visuals as 0.1.4, plus `tint.ts` as the single `TINT_COVERAGE` source; shader `#define`s and `pgTintCoverage()` are generated from it and injected into `GLASS_FS`). Do not edit here; fix upstream and re-sync (copy the directory, keep this README). Local deviation 2026-12-19 (Sam): stronger refraction in GlassPanel.tsx — 19px rim bend at strength 1 (was 14px), bezel widened ~15%, default chroma 0.32 (was 0.25). Port upstream on next sync. Local deviation 2026-12-19 (Sam): visible-on-black glass — aurora backdrop in PortalShell, lighter dark tints, GlassPanel specular default 0.7, shader hairline 0.20+0.16·specular toward 0.72 grey, aurora glow toned down (0.30→0.16). Port upstream on next sync.
Unit tests live in `__tests__/` (ported from portal-glass 0.1.6-proto / N-19-fixed contrast test). Glass *src* is unchanged from 0.1.5 (`e991481` / Greg `496f169`).

Used by `ui/src/components/` (Brad's shell):
- `<GlassProvider glass={settings.glass} backdrop="solid" onAccent={pickOnAccent(accent)}>` (`auto` also resolves to `off` on software GL / reduced motion in PortalShell);
  Sam: solid black background, orange only for accents. `staticBackdrop` unless Settings > Appearance > Animated backdrop.
- Panels: `GlassPanel` with radii from `components/corners.ts` (aliases of the squircle `RADIUS` tokens, smoothing 0.6).
  Plain DOM elements get G2 corners from `components/SquircleDom.tsx`, built only from the canonical
  `squircle.ts` helpers (native corner-shape + nativeSquirclePath clip, or squirclePath in svg mode / `?forceSvg`).
- Text on orange fills uses `var(--on-accent)` = the provider's `--pg-on-accent` (#0A0A0A on #FF7A1A, 7.6:1).
- Terminal behind layer-1 overlays: `useGlassSource(canvas)` fed by Greg's `XtermBundle.mirrorTo()`.

No CSS blur anywhere (`npm run build` runs scripts/no-blur.mjs).
