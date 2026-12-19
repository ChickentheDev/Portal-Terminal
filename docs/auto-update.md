# Auto-update

Portal Terminal checks GitHub Releases for updates once on launch (quietly, a few
seconds in) and on demand in **Settings → Updates & about → Check for updates**.
When a newer signed release exists, a glass banner offers **Install & restart**;
the update downloads, installs in place, and relaunches the app.

How it works:

- `tauri-plugin-updater` + `tauri-plugin-process` (Rust), `@tauri-apps/plugin-updater`
  + `@tauri-apps/plugin-process` (UI, `ui/src/api/updater.ts`).
- Endpoint (`src-tauri/tauri.conf.json` → `plugins.updater.endpoints`):
  `https://github.com/ChickentheDev/Portal-Terminal/releases/latest/download/latest.json`
  — so updates only flow from the release GitHub marks **Latest** (not a pre-release).
- `bundle.createUpdaterArtifacts` is currently **false** (v0.4.1): with it true and
  no signing key in CI, `tauri build` fails the whole release. Flip it back to
  true in the same change that adds the `TAURI_SIGNING_PRIVATE_KEY` secret and
  the updated release workflow; then Tauri emits signed updater artifacts
  (macOS `.app.tar.gz`, Linux `.AppImage`, each with a `.sig`).
- `.github/workflows/release.yml` uploads those artifacts plus a merged `latest.json`
  (platforms `darwin-aarch64`, `linux-x86_64`) to the release.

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
3. Cut the next release as usual (version bump + `v*` tag, marked Latest). CI then
   signs the updater artifacts and publishes `latest.json`; installed apps on the
   previous signed release will offer the update.

Until the secret exists and `createUpdaterArtifacts` is flipped back on, CI builds
installers **without** updater artifacts so releases keep working, and the in-app
check finds no `latest.json` and stays quiet (friendly "no update feed" message).
Local `npm run build` works without the key while artifacts are off.
