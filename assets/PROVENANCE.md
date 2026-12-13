# Asset provenance

All screenshots are captures of the real v0.4.0 `.deb` (first upload, sha256 `49b2bdfd...`; the re-uploaded 0.4.0 build differs only in version strings), run on Linux x86_64 under Xvfb at 1280×800 with software rendering (no GPU), on 2026-12-13. The demo project is a small Rust crate created for the capture. No mock backend was used.

Because rendering was software-only, glass surfaces show the plain-tint fallback. No GPU capture of the WebGL2 glass exists yet.

| File | What it is | Source |
|---|---|---|
| `readme-hero.png` (1600×900) | README banner. Logo, tagline, four verified numbers with the software-rendering footnote, split-search screenshot | `assets-src/hero.html` |
| `social-preview.png` (1280×640) | GitHub social preview. No benchmark numbers | `assets-src/social.html` |
| `screenshot-split-search.png` | Two panes, regex search `Cargo|README|src` with 4 matches | live capture |
| `screenshot-command-blocks.png` | Blocks panel open: exit status, duration, Copy, Rerun | live capture |
| `screenshot-terminal.png` | Single terminal, default Black theme | live capture |
| `screenshot-themes.png` (1920×968) | Black, Nord, Dracula, One Dark, Warp Dark, Solarized Dark. White is left out because its pills have low contrast under software rendering | `assets-src/themes.html` + live captures |

Not used on purpose: the shots in `/workspace/portal-terminal-shots/brad/` come from the browser preview with a mock PTY and demo chats (footer reads "MOCKUP"), and `/workspace/portal-terminal-shots/0*.png` come from the dev1 build with a "Chat arrives in dev4" placeholder.

Logo: `/workspace/portal-terminal-marketing/reference/icon.png`, placed unmodified (copy in `assets-src/icon.png`). Colors: `#000000`, `#2E3035`, `#383B41`, `#FF7A1A`; text on orange is `#0A0A0A`. Rounded boxes use a superellipse (n = 3.5) corner path, not circular arcs.

Re-render: `google-chrome --headless=new --no-sandbox --hide-scrollbars --force-device-scale-factor=1 --window-size=1600,900 --screenshot=out.png file:///.../assets-src/hero.html`
