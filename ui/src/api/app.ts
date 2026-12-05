import { inTauri, invoke } from './transport';
import type { AppInfo, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  host: 'http://127.0.0.1:11434', model: 'hermes3:8b', ctx: 8192, maxSteps: 15, timeout: 120,
  theme: 'dark', accent: '', termFontFamily: 'system', chatFontFamily: 'system', chatFont: 15,
  startDir: '', instructions: '', snippets: [], termFont: 13, shell: '', autoOllama: true,
  nanoComplete: true, shellIntegration: true, projectContext: true, fallbackEnabled: true, fallback: null, layout: 'stacked', glass: 'auto',
};

// Browser preview / Brad's mock: settings live in localStorage.
const MOCK_KEY = 'portal.mock.settings';
const mockSettings = (): Settings => {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(MOCK_KEY) || '{}') }; }
  catch { return DEFAULT_SETTINGS; }
};

export const getSettings = (): Promise<Settings> =>
  inTauri() ? invoke<Settings>('settings_get') : Promise.resolve(mockSettings());

/** v0.3.9 settings:set. Returns the normalized settings actually saved. */
export const setSettings = (patch: Partial<Settings>): Promise<Settings> => {
  if (inTauri()) return invoke<Settings>('settings_set', { patch });
  const next = { ...mockSettings(), ...patch } as Settings;
  if (next.layout !== 'side') next.layout = 'stacked';
  if (next.glass !== 'on' && next.glass !== 'off') next.glass = 'auto';
  localStorage.setItem(MOCK_KEY, JSON.stringify(next));
  return Promise.resolve(next);
};

export const getAppInfo = (): Promise<AppInfo> =>
  inTauri()
    ? invoke<AppInfo>('app_info')
    : Promise.resolve({ version: '0.4.0-dev1', coreVersion: 'mock', platform: 'browser', dataDir: '', defaultShell: 'mock', shellIntegrationDir: null, startView: null, renderer: null, hardwareGl: true });

/** Ctrl+= / Ctrl+- / Ctrl+0 page zoom. Browser preview falls back to CSS zoom. */
export const setZoom = (factor: number): Promise<number> => {
  const f = Math.min(5, Math.max(0.25, Number.isFinite(factor) ? factor : 1));
  if (inTauri()) return invoke<number>('ui_set_zoom', { factor: f });
  (document.documentElement.style as CSSStyleDeclaration & { zoom: string }).zoom = String(f);
  return Promise.resolve(f);
};
