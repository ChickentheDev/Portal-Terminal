import { describe, expect, it, vi, afterEach } from 'vitest';
import { checkForUpdate, checkGithubRelease, compareVersions, mockUpdateBanner, parseReleaseNotes, shouldAutoInstall } from '../updater';

const signedCheck = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-updater', () => ({ check: signedCheck }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.4.0' }));

describe('compareVersions', () => {
  it('orders releases', () => {
    expect(compareVersions('0.4.1', '0.4.0')).toBeGreaterThan(0);
    expect(compareVersions('v0.4.1', '0.4.1')).toBe(0);
    expect(compareVersions('0.4.0', '0.4.1')).toBeLessThan(0);
    expect(compareVersions('0.5.0', '0.4.9')).toBeGreaterThan(0);
    expect(compareVersions('0.4.1', '0.4.1-beta')).toBeGreaterThan(0);
  });
});

describe('parseReleaseNotes', () => {
  it('splits Features/Hotfixes sections and strips markdown', () => {
    const sections = parseReleaseNotes([
      '## Features',
      '- **Chat works** with `hermes3:8b`',
      '- First-open Ollama setup',
      '',
      '## Hotfixes',
      '- Replies no longer render twice',
    ].join('\n'));
    expect(sections).toEqual([
      { title: 'Features', items: ['Chat works with hermes3:8b', 'First-open Ollama setup'] },
      { title: 'Hotfixes', items: ['Replies no longer render twice'] },
    ]);
  });

  it('handles notes without headings and empty notes', () => {
    expect(parseReleaseNotes('- one\n- two')[0].items).toEqual(['one', 'two']);
    expect(parseReleaseNotes('')).toEqual([]);
    expect(parseReleaseNotes(undefined)).toEqual([]);
  });
});

describe('checkGithubRelease fallback', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('notifies with notes when a newer release exists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{
        tag_name: 'v0.4.1',
        body: '## Features\n- Chat works\n## Hotfixes\n- No double replies',
        html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.1',
      }],
    })));
    const r = await checkGithubRelease('0.4.0');
    expect(r.status).toBe('available');
    if (r.status === 'available') {
      expect(r.update.version).toBe('0.4.1');
      expect(r.update.source).toBe('github');
      expect(parseReleaseNotes(r.update.notes).map((s) => s.title)).toEqual(['Features', 'Hotfixes']);
    }
  });

  it('reports current when already on the latest', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{ tag_name: 'v0.4.1', body: '', html_url: '' }],
    })));
    expect((await checkGithubRelease('0.4.1')).status).toBe('current');
  });

  it('notifies for a newer pre-release (releases/latest would hide it)', async () => {
    // Sam on 0.4.1, v0.4.2 published as pre-release: list includes it,
    // /releases/latest would still return v0.4.1.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(url).toContain('/releases?');
      expect(url).not.toContain('/releases/latest');
      return {
        ok: true,
        json: async () => [
          { tag_name: 'v0.4.2', prerelease: true, body: '## Features\n- Agent executes commands\n- Full-Access mode\n## Hotfixes\n- Update check sees pre-releases', html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.2' },
          { tag_name: 'v0.4.1', prerelease: false, body: '', html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.1' },
        ],
      };
    }));
    const r = await checkGithubRelease('0.4.1');
    expect(r.status).toBe('available');
    if (r.status === 'available') {
      expect(r.update.version).toBe('0.4.2');
      expect(parseReleaseNotes(r.update.notes).map((s) => s.title)).toEqual(['Features', 'Hotfixes']);
    }
  });

  it('ignores drafts and picks highest version regardless of list order', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [
        { tag_name: 'v0.4.1', body: '', html_url: '' },
        { tag_name: 'v0.5.0', draft: true, body: '', html_url: '' },
        { tag_name: 'v0.4.2', prerelease: true, body: '## Features\n- Agent loop', html_url: '' },
      ],
    })));
    const r = await checkGithubRelease('0.4.1');
    expect(r.status).toBe('available');
    if (r.status === 'available') expect(r.update.version).toBe('0.4.2');
    expect((await checkGithubRelease('0.4.2')).status).toBe('current');
  });

  it('ignores the ancient mis-tagged v1.0.0 pre-release (Sam 0.4.2 banner)', async () => {
    // Real list shape: Oct 11 pre-release tagged v1.0.0 (title v0.1.1)
    // outranks v0.4.3 by raw semver. Date anchor + full-release
    // preference must pick v0.4.3 for a 0.4.2 install.
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [
        { tag_name: 'v0.4.3', prerelease: false, published_at: '2026-12-19T10:20:00Z', body: '## Features\n- Banner', html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.3' },
        { tag_name: 'v0.4.2', prerelease: false, published_at: '2026-12-19T10:05:00Z', body: '', html_url: '' },
        { tag_name: 'v1.0.0', prerelease: true, published_at: '2026-10-11T00:00:00Z', body: '', html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v1.0.0' },
      ],
    })));
    const r = await checkGithubRelease('0.4.2');
    expect(r.status).toBe('available');
    if (r.status === 'available') {
      expect(r.update.version).toBe('0.4.3');
      expect(r.update.releaseUrl).toContain('/v0.4.3');
    }
    // And on 0.4.3 itself the stale tag must not resurface.
    expect((await checkGithubRelease('0.4.3')).status).toBe('current');
  });

  it('caps insane version jumps even when freshly published', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [
        { tag_name: 'v9.0.0', prerelease: false, published_at: '2026-12-20T00:00:00Z', body: '', html_url: '' },
        { tag_name: 'v0.4.3', prerelease: false, published_at: '2026-12-19T10:20:00Z', body: '', html_url: '' },
      ],
    })));
    expect((await checkGithubRelease('0.4.3')).status).toBe('current');
  });

  it('fails soft offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await checkGithubRelease('0.4.0')).status).toBe('unavailable');
  });
});

describe('checkForUpdate signed-feed short-circuit (Sam 0.4.0 -> v0.4.1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); signedCheck.mockReset(); });

  const githubLatest = (tag: string) => vi.fn(async () => ({
    ok: true,
    json: async () => [{
      tag_name: tag,
      body: '## Features\n- Update notification\n## Hotfixes\n- No double replies',
      html_url: `https://github.com/ChickentheDev/Portal-Terminal/releases/tag/${tag}`,
    }],
  }));

  it('signed feed is authoritative: null means current, no GitHub fallback', async () => {
    // latest.json is live on v0.4.3+; a successful signed check returning
    // null must not fall through to the releases list, where the stale
    // v1.0.0 pre-release was outranking real releases (Sam, 2026-12-19).
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    signedCheck.mockResolvedValue(null);
    const fetchSpy = githubLatest('v1.0.0');
    vi.stubGlobal('fetch', fetchSpy);
    expect((await checkForUpdate()).status).toBe('current');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('falls back to GitHub when signed check throws (latest.json 404)', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    signedCheck.mockRejectedValue(new Error('Could not fetch a valid release JSON from the remote'));
    vi.stubGlobal('fetch', githubLatest('v0.4.1'));
    expect((await checkForUpdate()).status).toBe('available');
  });

  it('reports current when signed null and GitHub latest is not newer', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    signedCheck.mockResolvedValue(null);
    vi.stubGlobal('fetch', githubLatest('v0.4.0'));
    expect((await checkForUpdate()).status).toBe('current');
  });
});

describe('launch banner auto-install', () => {
  it('only signed updates auto-install; github fallback is manual Download', async () => {
    const signed = mockUpdateBanner('downloading')!;
    const github = mockUpdateBanner('github')!;
    expect(shouldAutoInstall(signed.update)).toBe(true);
    expect(signed.phase).toBe('downloading');
    expect(shouldAutoInstall(github.update)).toBe(false);
    expect(github.phase).toBe('manual');
    expect(mockUpdateBanner('ready')!.phase).toBe('ready');
    expect(mockUpdateBanner('nope')).toBeNull();
  });

  it('github fallback update rejects downloadAndInstall (no in-place install)', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => [
      { tag_name: 'v0.4.3', body: '## Features\n- Banner', html_url: 'https://example.invalid/r', draft: false },
    ] }));
    const r = await checkGithubRelease('0.4.2');
    expect(r.status).toBe('available');
    if (r.status === 'available') {
      expect(shouldAutoInstall(r.update)).toBe(false);
      await expect(r.update.downloadAndInstall()).rejects.toThrow(/Signed update feed/);
    }
    vi.unstubAllGlobals();
  });
});
