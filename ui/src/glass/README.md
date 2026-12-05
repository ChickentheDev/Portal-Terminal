# ui/src/glass

Verbatim copy of the canonical Liquid Glass library, `/workspace/portal-glass/src/glass` @ `36aae8e`
(0.1.2-proto: G2 squircle corners, solid backdrop, no glint). Do not edit here; fix upstream and
re-sync (copy the directory, keep this README). Next sync: 0.1.3 (adds the `--on-accent` token).

Used by `ui/src/components/` (Brad's shell):
- `<GlassProvider glass={settings.glass} backdrop="solid">` (`auto` also resolves to `off` on software GL / reduced motion in PortalShell);
  Sam: solid black background, orange only for accents. `staticBackdrop` unless Settings > Appearance > Animated backdrop.
- Panels: `GlassPanel` with radii from `components/corners.ts` (aliases of the squircle `RADIUS` tokens, smoothing 0.6).
  Plain DOM elements get G2 corners from `components/SquircleDom.tsx`.
- Terminal behind layer-1 overlays: `useGlassSource(canvas)` fed by Greg's `XtermBundle.mirrorTo()`.

No CSS blur anywhere (`npm run build` runs scripts/no-blur.mjs).
