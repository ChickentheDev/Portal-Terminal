# ui/src/glass

Verbatim copy of the canonical Liquid Glass library, `/workspace/portal-glass/src/glass` @ `2b239bd`
(0.1.4-proto: G2 squircle corners, solid backdrop, `onAccent` / `--pg-on-accent`, `squircle` prop + `?forceSvg`, G2 focus rings (`focusRing` / `useFocusRing`),
`contrast.ts`). Do not edit here; fix upstream and re-sync (copy the directory, keep this README).

Used by `ui/src/components/` (Brad's shell):
- `<GlassProvider glass={settings.glass} backdrop="solid" onAccent={pickOnAccent(accent)}>` (`auto` also resolves to `off` on software GL / reduced motion in PortalShell);
  Sam: solid black background, orange only for accents. `staticBackdrop` unless Settings > Appearance > Animated backdrop.
- Panels: `GlassPanel` with radii from `components/corners.ts` (aliases of the squircle `RADIUS` tokens, smoothing 0.6).
  Plain DOM elements get G2 corners from `components/SquircleDom.tsx`, built only from the canonical
  `squircle.ts` helpers (native corner-shape + nativeSquirclePath clip, or squirclePath in svg mode / `?forceSvg`).
- Text on orange fills uses `var(--on-accent)` = the provider's `--pg-on-accent` (#0A0A0A on #FF7A1A, 7.6:1).
- Terminal behind layer-1 overlays: `useGlassSource(canvas)` fed by Greg's `XtermBundle.mirrorTo()`.

No CSS blur anywhere (`npm run build` runs scripts/no-blur.mjs).
