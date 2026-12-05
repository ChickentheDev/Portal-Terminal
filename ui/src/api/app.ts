import { inTauri, invoke } from './transport';
import type { AppInfo, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  host: 'http://127.0.0.1:11434', model: 'hermes3:8b', ctx: 8192, maxSteps: 15, timeout: 120,
  theme: 'dark', accent: '', termFontFamily: 'system', chatFontFamily: 'system', chatFont: 15,
  startDir: '', instructions: '', snippets: [], termFont: 13, shell: '', autoOllama: true,
  nanoComplete: true, shellIntegration: true, projectContext: true, fallbackEnabled: true, fallback: null,
};

export const getSettings = (): Promise<Settings> =>
  inTauri() ? invoke<Settings>('settings_get') : Promise.resolve(DEFAULT_SETTINGS);

export const getAppInfo = (): Promise<AppInfo> =>
  inTauri()
    ? invoke<AppInfo>('app_info')
    : Promise.resolve({ version: '0.4.0-dev1', coreVersion: 'mock', platform: 'browser', dataDir: '', defaultShell: 'mock', shellIntegrationDir: null });
