# Hotfixes — UI fixes without a new version

Sam's rule (2026-12-19): hotfixes auto-apply without issuing a new version.

## How it works

1. On launch the app fetches `hotfix.json` from this repo (`main`, raw GitHub).
2. If `id` is newer than the stored hotfix (and the app version is inside
   `minVersion`/`maxVersion` when set), it downloads the bundle at `url`,
   verifies its **sha256** against the manifest, and stores it in
   `<data_dir>/hotfix/`. Bundle URLs must live in this repo; cap is 2 MB.
3. A small toast says the hotfix downloaded — **Apply now** reloads the
   webview, or it applies on next restart. At boot the stored bundle loads
   through the `hotfix://` protocol, and a "Hotfix applied (#id)" toast
   shows once.
4. No version bump, no release, no installer. Settings → Updates & about
   shows the applied hotfix id.

## Honest limit

A hotfix bundle is JavaScript/CSS running in the webview. It can patch UI
behaviour and styling (inject CSS, fix DOM wiring, work around a UI bug).
It **cannot** change Rust/native code — those fixes still need a real
release through the signed updater. The UI says this in Settings.

## Publish one

Write a bundle (plain JS, runs after the shell mounts; guard everything so
a bad bundle can never block the app):

```js
// example: CSS fix + marker
(() => {
  try {
    const style = document.createElement('style');
    style.textContent = '.pt-toast { bottom: 40px; }';
    document.head.appendChild(style);
    window.__PT_HOTFIX_ID__ = 1;
  } catch (e) { console.error('hotfix failed', e); }
})();
```

Then:

```bash
node tools/publish-hotfix.mjs path/to/bundle.js "what it fixes" [--min 0.4.4] [--max 0.4.9]
git add hotfix.json hotfix/bundle-<id>.js
git commit -m "hotfix #<id>: what it fixes"
git push
```

The script bumps the id, copies the bundle to `hotfix/bundle-<id>.js`, and
writes `hotfix.json` with the raw URL + sha256.

## Rollback

Publish a higher id whose bundle undoes the bad one (or an empty no-op
bundle). Ids only move forward — apps ignore equal/older ids, so never
edit a published bundle in place; its sha256 would stop matching anyway.

## Security

Trust root is this GitHub repo over HTTPS plus the manifest sha256. Anyone
who can push to `main` can ship a hotfix — same trust as a release. The
bundle loads via a custom protocol so CSP stays strict
(`script-src 'self' hotfix:`), no `unsafe-inline`/`unsafe-eval`.
