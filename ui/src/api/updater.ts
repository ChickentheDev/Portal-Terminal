// Auto-update (Sam, 2026-12-19): tauri-plugin-updater against GitHub Releases,
// with a GitHub Releases API fallback while the signed feed (latest.json) is
// dormant. On launch a prominent glass banner pops up on the main screen
// (not Settings): version + Features/Hotfixes notes, and for signed updates
// the download + install starts automatically with a progress bar, then
// "Restart to update" — quitting and relaunching applies it too. Settings
// keeps the manual Check for updates. GitHub-fallback updates cannot install
// in place, so their banner offers a Download button instead.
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
  /**
   * Signed: download + install in the background WITHOUT relaunching — the
   * new build applies on quit/relaunch (or via relaunchApp()). This is what
   * the launch banner runs automatically. GitHub: rejects (no in-place
   * install possible until the signed feed is live).
   */
  downloadAndInstall: (onProgress?: (pct: number | null) => void) => Promise<void>;
}

/** Only signed-feed updates can auto-download/install in place. */
export function shouldAutoInstall(update: AvailableUpdate): boolean {
  return update.source === 'signed';
}

/** Relaunch the app (applies an already-installed update). */
export async function relaunchApp(): Promise<void> {
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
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

interface GithubRelease { tag_name?: string; body?: string; html_url?: string; draft?: boolean; prerelease?: boolean; published_at?: string; created_at?: string }

/**
 * Sane-jump cap: a fallback candidate more than one major ahead of the
 * installed build is a mis-tag, not an update (the ancient Oct v1.0.0
 * pre-release, title v0.1.1, outranked v0.4.3 by raw semver — Sam,
 * 2026-12-19). One major up is allowed so a real v1.0.0 still notifies
 * 0.x builds; the date + pre-release filters below kill the stale tag.
 */
export function isSaneJump(version: string, currentVersion: string): boolean {
  const major = (v: string) => parseInt(v.replace(/^v/i, '').split('.')[0], 10) || 0;
  return major(version) - major(currentVersion) <= 1;
}

/**
 * Fallback while latest.json is unpublished: newest GitHub release + notes.
 * Guards against stale/mis-tagged releases (v1.0.0 incident): candidates
 * must be newer than the installed version, published AFTER the installed
 * version's own release (tags predating it are ignored), and within a sane
 * version jump. Full releases win; pre-releases only notify when no newer
 * full release exists, so pre-release builds still notify like full ones.
 */
export async function checkGithubRelease(currentVersion: string): Promise<UpdateCheck> {
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return { status: 'unavailable', reason: 'No update feed published yet — you are on the latest build we can check.' };
    const list = await res.json() as GithubRelease[];
    const all = (Array.isArray(list) ? list : [])
      .filter((r) => !r.draft && r.tag_name)
      .map((r) => ({
        rel: r,
        version: (r.tag_name ?? '').replace(/^v/i, ''),
        published: Date.parse(r.published_at ?? r.created_at ?? '') || null,
      }))
      .filter((c) => c.version);
    if (!all.length) return { status: 'unavailable', reason: 'No update feed published yet — you are on the latest build we can check.' };
    // Anchor: when the installed version itself was published. Anything
    // tagged before that cannot be an update to it, whatever its number.
    const anchor = all.find((c) => compareVersions(c.version, currentVersion) === 0)?.published ?? null;
    const newer = all.filter((c) =>
      compareVersions(c.version, currentVersion) > 0 &&
      isSaneJump(c.version, currentVersion) &&
      (anchor === null || c.published === null || c.published > anchor));
    const full = newer.filter((c) => !c.rel.prerelease);
    const pool = (full.length ? full : newer)
      .sort((a, b) => compareVersions(b.version, a.version));
    if (!pool.length) return { status: 'current' };
    const { rel, version } = pool[0];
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
        downloadAndInstall: () => Promise.reject(new Error('Signed update feed not live yet — use Download.')),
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
    // Signed feed is authoritative when present: latest.json is live on
    // v0.4.3+ releases, and a successful check() returning null means the
    // signed feed answered "nothing newer" — trust it. Falling through to
    // the GitHub list here is what let the ancient mis-tagged v1.0.0
    // pre-release outrank v0.4.3 in the banner (Sam, 2026-12-19). The
    // GitHub fallback now runs only when check() throws (feed unreachable
    // / unpublished), which is the pre-0.4.3 dormant-feed case.
    if (!u) return { status: 'current' };
    const releaseUrl = `${RELEASES_URL}/tag/v${u.version}`;
    return {
      status: 'available',
      update: {
        version: u.version,
        currentVersion: u.currentVersion,
        notes: u.body || undefined,
        releaseUrl,
        source: 'signed',
        downloadAndInstall: async (onProgress) => {
          let total = 0, got = 0;
          await u.downloadAndInstall((e) => {
            if (e.event === 'Started') total = e.data.contentLength ?? 0;
            else if (e.event === 'Progress') { got += e.data.chunkLength; onProgress?.(total ? Math.round((got / total) * 100) : null); }
            else if (e.event === 'Finished') onProgress?.(100);
          });
        },
        install: async (onProgress) => {
          let total = 0, got = 0;
          await u.downloadAndInstall((e) => {
            if (e.event === 'Started') total = e.data.contentLength ?? 0;
            else if (e.event === 'Progress') { got += e.data.chunkLength; onProgress?.(total ? Math.round((got / total) * 100) : null); }
            else if (e.event === 'Finished') onProgress?.(100);
          });
          await relaunchApp();
        },
      },
    };
  } catch {
    // No latest.json yet / unsigned / offline: try the GitHub release itself
    // so the user still gets notified with notes + a download link.
    return checkGithubRelease(currentVersion);
  }
}

export type UpdateBannerPhase = 'downloading' | 'ready' | 'error' | 'manual';

/** Browser-preview mock for the launch banner (?update=downloading|ready|error|github). */
export function mockUpdateBanner(kind: string): { update: AvailableUpdate; phase: UpdateBannerPhase; pct: number | null } | null {
  if (!['downloading', 'ready', 'error', 'github'].includes(kind)) return null;
  const github = kind === 'github';
  const update: AvailableUpdate = {
    version: '0.4.3', currentVersion: '0.4.2',
    notes: '## Features\n- Launch update banner with auto-download\n- Full-Access mode\n## Hotfixes\n- Double chat output\n- Update check missing releases',
    releaseUrl: `${RELEASES_URL}/tag/v0.4.3`,
    source: github ? 'github' : 'signed',
    install: async () => {},
    downloadAndInstall: async () => {},
  };
  return { update, phase: github ? 'manual' : kind as UpdateBannerPhase, pct: kind === 'downloading' ? 62 : kind === 'ready' ? 100 : null };
}
