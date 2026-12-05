# Liquid Glass (Brad)

WebGL2 shader layer — see ARCHITECTURE.md §7 for the plan and constraints.
No CSS `backdrop-filter` / `filter: blur()` anywhere (`npm run check:noblur`
fails the build). Suggested entry point: `LiquidGlass.tsx` exporting a
`<GlassSurface>` that registers rects with one shared full-window canvas.
