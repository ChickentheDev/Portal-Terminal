// Auto-update (Sam, 2026-12-19): tauri-plugin-updater against GitHub Releases.
// Endpoint + pubkey live in src-tauri/tauri.conf.json (plugins.updater); CI signs
// the updater artifacts and publishes latest.json (see .github/workflows/release.yml).
// Updates only install when the release was signed with the matching private key
// (TAURI_SIGNING_PRIVATE_KEY repo secret) — unsigned/dev builds check and fail soft.
import { inTauri } from './transport';

export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  notes?: string;
  /** Download + install, then relaunch. Rejects if signing/network fails. */
  install: (onProgress?: (pct: number | null) => void) => Promise<void>;
}

export type UpdateCheck =
  | { status: 'available'; update: AvailableUpdate }
  | { status: 'current' }
  | { status: 'unavailable'; reason: string };

/** Check GitHub Releases for a newer signed build. Never throws. */
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (!inTauri()) return { status: 'unavailable', reason: 'Updates run in the installed app, not the browser preview.' };
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const u = await check();
    if (!u) return { status: 'current' };
    return {
      status: 'available',
      update: {
        version: u.version,
        currentVersion: u.currentVersion,
        notes: u.body || undefined,
        install: async (onProgress) => {
          let total = 0, got = 0;
          await u.downloadAndInstall((e) => {
            if (e.event === 'Started') total = e.data.contentLength ?? 0;
            else if (e.event === 'Progress') { got += e.data.chunkLength; onProgress?.(total ? Math.round((got / total) * 100) : null); }
            else if (e.event === 'Finished') onProgress?.(100);
          });
          const { relaunch } = await import('@tauri-apps/plugin-process');
          await relaunch();
        },
      },
    };
  } catch (e) {
    // No latest.json yet, unsigned release, offline, dev build: all land here.
    // Fail soft with a friendly line — never surface the raw plugin error.
    const raw = e instanceof Error ? e.message : String(e);
    const reason = /valid release JSON|404|not found/i.test(raw)
      ? 'No update feed published yet — you are on the latest build we can check.'
      : /network|fetch|dns|connect|timed? ?out/i.test(raw)
        ? 'Could not reach the update feed — check your connection and try again.'
        : 'Update check is unavailable in this build.';
    return { status: 'unavailable', reason };
  }
}
