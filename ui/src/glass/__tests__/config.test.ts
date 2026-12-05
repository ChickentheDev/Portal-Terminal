import { describe, expect, it } from 'vitest';
import { readOverrides, resolveMode } from '../config';

describe('glass setting + fallback reason', () => {
  it('resolves mode and reason', () => {
    expect(resolveMode({ supported: true, setting: 'auto', failure: null })).toEqual({ mode: 'webgl2', reason: null });
    expect(resolveMode({ supported: false, setting: 'on', failure: null })).toEqual({ mode: 'fallback', reason: 'no-webgl2' });
    expect(resolveMode({ supported: true, setting: 'off', failure: null })).toEqual({ mode: 'fallback', reason: 'user' });
    expect(resolveMode({ supported: true, setting: 'auto', failure: 'perf' })).toEqual({ mode: 'fallback', reason: 'perf' });
    expect(resolveMode({ supported: true, setting: 'on', failure: 'perf' })).toEqual({ mode: 'webgl2', reason: null });
    expect(resolveMode({ supported: true, setting: 'on', failure: 'lost' })).toEqual({ mode: 'fallback', reason: 'context-lost' });
    expect(resolveMode({ supported: true, setting: 'auto', failure: 'init' })).toEqual({ mode: 'fallback', reason: 'no-webgl2' });
  });
  it('reads URL and window overrides (URL wins)', () => {
    expect(readOverrides('?glass=fallback&glassThreshold=55')).toEqual({ glass: 'off', perfThresholdMs: 55 });
    expect(readOverrides('?glass=on')).toEqual({ glass: 'on' });
    expect(readOverrides('?glass=bogus&glassThreshold=-3')).toEqual({});
    expect(readOverrides('', { __portalGlassOverrides: { glass: 'off', perfThresholdMs: 9 } })).toEqual({ glass: 'off', perfThresholdMs: 9 });
    expect(readOverrides('?glass=auto', { __portalGlassOverrides: { glass: 'off' } })).toEqual({ glass: 'auto' });
  });
});

describe('?forceSvg squircle override (0.1.3)', () => {
  it('?forceSvg / ?forceSvg=1 / ?squircle=svg force the SVG path; ?forceSvg=0 and absence do not', () => {
    expect(readOverrides('?forceSvg').squircle).toBe('svg');
    expect(readOverrides('?split&forceSvg=1').squircle).toBe('svg');
    expect(readOverrides('?squircle=svg').squircle).toBe('svg');
    expect(readOverrides('?squircle=auto').squircle).toBe('auto');
    expect(readOverrides('?forceSvg=0').squircle).toBeUndefined();
    expect(readOverrides('?glass=on').squircle).toBeUndefined();
    expect(readOverrides('', { __portalGlassOverrides: { squircle: 'svg' } }).squircle).toBe('svg');
  });
});
