import { describe, expect, it, vi, afterEach } from 'vitest';
import { checkGithubRelease, compareVersions, parseReleaseNotes } from '../updater';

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
      json: async () => ({
        tag_name: 'v0.4.1',
        body: '## Features\n- Chat works\n## Hotfixes\n- No double replies',
        html_url: 'https://github.com/ChickentheDev/Portal-Terminal/releases/tag/v0.4.1',
      }),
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
      json: async () => ({ tag_name: 'v0.4.1', body: '', html_url: '' }),
    })));
    expect((await checkGithubRelease('0.4.1')).status).toBe('current');
  });

  it('fails soft offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await checkGithubRelease('0.4.0')).status).toBe('unavailable');
  });
});
