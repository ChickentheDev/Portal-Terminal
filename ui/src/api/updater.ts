// Auto-update (Sam, 2026-12-19): tauri-plugin-updater against GitHub Releases,
// with a GitHub Releases API fallback while the signed feed (latest.json) is
// dormant. Either way the launch notification shows version + release notes
// (Features / Hotfixes) with Install / Later / View release.
// Endpoint + pubkey live in src-tauri/tauri.conf.json (plugins.updater).
// Signed installs only happen when the release was signed with the matching
// private key (TAURI_SIGNING_PRIVATE_KEY repo secret); the fallback opens the
// release page for a manual download instead.
import { inTauri, invoke } from './transport';

export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  notes?: string;
  releaseUrl: string;
  /** signed = in-place install; github = open release page to download */
  source: 'signed' | 'github';
  /** Signed: download + install + relaunch. GitHub: open the release page. */
  install: (onProgress?: (pct: number | null) => void) => Promise<void>;
}

export type UpdateCheck =
  | { status: 'available'; update: AvailableUpdate }
  | { status: 'current' }
  | { status: 'unavailable'; reason: string };

export const RELEASES_URL = 'https://github.com/ChickentheDev/Portal-Terminal/releases';
// Releases list, NOT /releases/latest: GitHub's "latest" excludes
// pre-releases, so a v0.4.2 pre-release would be invisible to 0.4.1 builds
// and the launch notification would never fire for it (Sam, 2026-12-19).
const RELEASES_API = 'https://api.github.com/repos/ChickentheDev/Portal-Terminal/releases?per_page=20';

/** Numeric semver-ish compare: >0 if a is newer than b. Pre-release suffix sorts older. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/i, '').split('-', 2);
    return { nums: core.split('.').map((n) => parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const pa = parse(a), pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d) return d;
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

export interface ReleaseNotesSection { title: string; items: string[] }

/**
 * Parse release-notes markdown into sections for the update notification.
 * Headings (## Features, ### Hotfixes, …) become sections; bullet lines
 * become items with markdown emphasis/links stripped. Notes without
 * headings land in one "What's new" section. Capped so the modal stays sane.
 */
export function parseReleaseNotes(notes?: string): ReleaseNotesSection[] {
  if (!notes?.trim()) return [];
  const clean = (s: string) => s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
  const sections: ReleaseNotesSection[] = [];
  let current: ReleaseNotesSection = { title: "What's new", items: [] };
  const push = () => { if (current.items.length) sections.push(current); };
  for (const raw of notes.split('\n')) {
    const line = raw.trim();
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (heading) {
      push();
      current = { title: clean(heading[1]), items: [] };
      continue;
    }
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) current.items.push(clean(bullet[1]));
    else if (line && current.items.length === 0 && !/^portal terminal/i.test(line)) {
      current.items.push(clean(line));
    }
  }
  push();
  return sections
    .map((s) => ({ ...s, items: s.items.slice(0, 8) }))
    .slice(0, 4);
}

export async function openReleaseUrl(url: string): Promise<void> {
  if (inTauri()) await invoke('open_url', { url });
  else window.open(url, '_blank', 'noopener');
}
const openRelease = openReleaseUrl;

interface GithubRelease { tag_name?: string; body?: string; html_url?: string; draft?: boolean; prerelease?: boolean }

/**
 * Fallback while latest.json is unpublished: newest GitHub release + notes.
 * Scans the releases list including pre-releases (drafts excluded) and picks
 * the highest version, so pre-release builds notify like full releases.
 */
export async function checkGithubRelease(currentVersion: string): Promise<UpdateCheck> {
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return { status: 'unavailable', reason: 'No update feed published yet — you are on the latest build we can check.' };
    const list = await res.json() as GithubRelease[];
    const candidates = (Array.isArray(list) ? list : [])
      .filter((r) => !r.draft && r.tag_name)
      .map((r) => ({ rel: r, version: (r.tag_name ?? '').replace(/^v/i, '') }))
      .filter((c) => c.version)
      .sort((a, b) => compareVersions(b.version, a.version));
    if (!candidates.length) return { status: 'unavailable', reason: 'No update feed published yet — you are on the latest build we can check.' };
    const { rel, version } = candidates[0];
    if (compareVersions(version, currentVersion) <= 0) return { status: 'current' };
    const releaseUrl = rel.html_url || `${RELEASES_URL}/tag/v${version}`;
    return {
      status: 'available',
      update: {
        version,
        currentVersion,
        notes: rel.body || undefined,
        releaseUrl,
        source: 'github',
        install: () => openRelease(releaseUrl),
      },
    };
  } catch {
    return { status: 'unavailable', reason: 'Could not reach the update feed — check your connection and try again.' };
  }
}

/** Check for a newer build: signed feed first, GitHub Releases fallback. Never throws. */
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (!inTauri()) return { status: 'unavailable', reason: 'Updates run in the installed app, not the browser preview.' };
  let currentVersion = '0.0.0';
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    currentVersion = await getVersion();
  } catch { /* fallback compare still runs with 0.0.0 */ }
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const u = await check();
    // Null only means the signed feed offered nothing — while latest.json is
    // dormant (or stale), a newer GitHub release can still exist. Fall
    // through to the Releases API instead of reporting "current" blind;
    // that short-circuit is why 0.4.0 builds said "no new releases" with
    // v0.4.1 published. Fallback 'current'/'unavailable' both mean current
    // here: the signed feed already answered successfully.
    if (!u) {
      const fb = await checkGithubRelease(currentVersion);
      return fb.status === 'available' ? fb : { status: 'current' };
    }
    const releaseUrl = `${RELEASES_URL}/tag/v${u.version}`;
    return {
      status: 'available',
      update: {
        version: u.version,
        currentVersion: u.currentVersion,
        notes: u.body || undefined,
        releaseUrl,
        source: 'signed',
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
  } catch {
    // No latest.json yet / unsigned / offline: try the GitHub release itself
    // so the user still gets notified with notes + a download link.
    return checkGithubRelease(currentVersion);
  }
}
