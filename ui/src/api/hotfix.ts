// Hotfix channel (Sam, 2026-12-19): UI fixes without a new version.
// Rust side (src-tauri/src/hotfix.rs) checks hotfix.json on GitHub, downloads
// + sha256-verifies a newer UI bundle, and stores it. At boot we load the
// stored bundle through the hotfix:// protocol; a freshly downloaded one
// applies on restart/reload. Rust/native fixes still need a real release.
import { inTauri, invoke } from './transport';

export interface HotfixStatus { appliedId: number; notes: string | null }
export interface HotfixCheck { status: 'downloaded' | 'current'; id: number; notes: string | null }

export const hotfixStatus = (): Promise<HotfixStatus> =>
  inTauri() ? invoke<HotfixStatus>('hotfix_status') : Promise.resolve({ appliedId: 0, notes: null });

export const hotfixCheck = (): Promise<HotfixCheck> =>
  inTauri() ? invoke<HotfixCheck>('hotfix_check') : Promise.resolve({ status: 'current', id: 0, notes: null });

/** Tauri custom-protocol URL; Windows webviews use the http://<scheme>.localhost form. */
export function hotfixBundleUrl(id: number, platform: string = navigator.platform): string {
  const base = /win/i.test(platform) ? 'http://hotfix.localhost/bundle.js' : 'hotfix://localhost/bundle.js';
  return `${base}?id=${id}`;
}

/**
 * Load the stored hotfix bundle (if any). Resolves the applied id, or 0.
 * The bundle is plain JS: it can inject CSS, patch DOM behaviour, and set
 * window.__PT_HOTFIX_ID__. It runs after the app shell mounts.
 */
export async function applyStoredHotfix(): Promise<number> {
  if (!inTauri()) return 0;
  const st = await hotfixStatus().catch(() => ({ appliedId: 0, notes: null }));
  if (!st.appliedId) return 0;
  await new Promise<void>((resolve) => {
    const s = document.createElement('script');
    s.src = hotfixBundleUrl(st.appliedId);
    s.dataset.ptHotfix = String(st.appliedId);
    s.onload = () => resolve();
    s.onerror = () => resolve(); // a broken hotfix must never block the app
    document.head.appendChild(s);
  });
  return st.appliedId;
}
