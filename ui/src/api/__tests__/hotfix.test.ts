import { describe, expect, it } from 'vitest';
import { hotfixBundleUrl } from '../hotfix';

describe('hotfix bundle url', () => {
  it('uses the custom protocol on mac/linux', () => {
    expect(hotfixBundleUrl(3, 'MacIntel')).toBe('hotfix://localhost/bundle.js?id=3');
    expect(hotfixBundleUrl(3, 'Linux x86_64')).toBe('hotfix://localhost/bundle.js?id=3');
  });
  it('uses http localhost form on Windows', () => {
    expect(hotfixBundleUrl(3, 'Win32')).toBe('http://hotfix.localhost/bundle.js?id=3');
  });
});
