# Auto-update

Portal Terminal checks GitHub Releases for updates shortly after launch and on
demand in **Settings → Updates & about → Check for updates** (manual check
stays in Settings).

When a newer release exists, a prominent glass **banner pops up on the main
screen** with the version and its Features/Hotfixes notes:

- **Signed update** (signed feed live): download + install start
  **automatically** in the background with an animated progress bar. When
  done the banner offers **Restart to update** — or just quit and relaunch,
  the installed build applies either way. **Later** dismisses that version;
  a failed download shows an error with **Retry**.
- **GitHub fallback** (signed feed not live yet): same banner, but with a
  **Download** button opening the release page — in-place install is only
  possible for signed artifacts.

How it works:

- `tauri-plugin-updater` + `tauri-plugin-process` (Rust), `@tauri-apps/plugin-updater`
  + `@tauri-apps/plugin-process` (UI, `ui/src/api/updater.ts`, banner in
  `ui/src/components/PortalShell.tsx`).
- Endpoint (`src-tauri/tauri.conf.json` → `plugins.updater.endpoints`):
  `https://github.com/ChickentheDev/Portal-Terminal/releases/latest/download/latest.json`
  — so signed updates only flow from the release GitHub marks **Latest**
  (not a pre-release).
- `bundle.createUpdaterArtifacts` is **true**. Release CI flips it off with a
  warning when the `TAURI_SIGNING_PRIVATE_KEY` secret is absent, so unsigned
  releases keep building instead of failing; with the secret present, Tauri
  emits signed updater artifacts (macOS `.app.tar.gz`, Linux `.AppImage`,
  each with a `.sig`).
- `.github/workflows/release.yml` uploads those artifacts plus a merged
  `latest.json` (platforms `darwin-aarch64`, `linux-x86_64`, notes taken from
  the release body so the banner shows real Features/Hotfixes) to the release.
- Local `npm run build` without the signing key: pass
  `--config '{"bundle":{"createUpdaterArtifacts":false}}'`.

## Signing key — required one-time setup (Sam)

Updater artifacts are minisign-signed; the app only installs updates signed by the
private key matching `plugins.updater.pubkey` in `tauri.conf.json`.

A keypair was generated 2026-12-19. The **public** key is committed in
`tauri.conf.json`. The **private** key is NOT in the repo and must never be committed.
It lives at `~/workspace/portal-terminal-secrets/updater.key` in Muse's workspace
(no password). To turn signed updates on:

1. Copy the private key somewhere safe of your own (password manager / offline backup).
   If it is lost, already-installed apps can never auto-update again — they would
   reject every future update's signature.
2. In GitHub → ChickentheDev/Portal-Terminal → Settings → Secrets and variables →
   Actions, add secret **`TAURI_SIGNING_PRIVATE_KEY`** with the full contents of
   `updater.key`. (`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is optional; this key has
   no password, leave it unset.)
3. Replace `.github/workflows/release.yml` on GitHub with the prepared final
   workflow (Muse's GitHub App cannot push workflow files — 403). The final
   workflow guards the unsigned case, signs updater artifacts when the secret
   exists, merges `latest.json` with the release body as notes, and uploads it
   to the release.
4. Cut the next release as usual (version bump + `v*` tag, marked Latest). CI then
   signs the updater artifacts and publishes `latest.json`; installed apps on
   the previous release auto-download it in the launch banner.

Until steps 2–3 are done, CI builds installers **without** updater artifacts
(guard flips `createUpdaterArtifacts` off with a warning) so releases keep
working, and the launch banner uses the GitHub fallback Download button.
