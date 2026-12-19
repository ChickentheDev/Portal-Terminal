// First-run local-AI setup (Sam, 2026-12-19): Ollama + Hermes detection and
// install/pull progress. Rust side: src-tauri/src/ollama_setup.rs.
import { Channel, inTauri, invoke } from './transport';

export interface OllamaStatus {
  platform: string;
  binaryPath: string | null;
  binaryPresent: boolean;
  running: boolean;
  version: string | null;
  model: string;
  modelPresent: boolean;
  models: string[];
  localHost: boolean;
  needsSetup: boolean;
}

export type SetupStep = 'install' | 'start' | 'pull' | 'ready';

export type SetupEvent =
  | {
      type: 'step';
      step: SetupStep;
      label: string;
      percent: number;
      completedBytes: number | null;
      totalBytes: number | null;
      message: string | null;
    }
  | { type: 'done' }
  | { type: 'error'; message: string }
  | { type: 'cancelled' };

export const SETUP_STEPS: { id: SetupStep; label: string }[] = [
  { id: 'install', label: 'Installing Ollama' },
  { id: 'start', label: 'Starting Ollama' },
  { id: 'pull', label: 'Downloading Hermes 3 8B' },
  { id: 'ready', label: 'Ready' },
];

export function stepIndex(step: SetupStep): number {
  return Math.max(0, SETUP_STEPS.findIndex((s) => s.id === step));
}

/** "2.1 GB of 4.7 GB" / "340 MB" — binary units, one decimal past MB. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${u <= 1 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

export function progressText(completed: number | null, total: number | null): string | null {
  if (completed == null) return null;
  return total != null && total > 0
    ? `${formatBytes(completed)} of ${formatBytes(total)}`
    : formatBytes(completed);
}

// Browser preview has no Rust side: report ready so the shell is not blocked.
// `?setup=installing|pulling|error|consent` forces the overlay for screenshots.
const mockStatus = (): OllamaStatus => ({
  platform: 'browser',
  binaryPath: null,
  binaryPresent: true,
  running: true,
  version: null,
  model: 'hermes3:8b',
  modelPresent: true,
  models: ['hermes3:8b'],
  localHost: true,
  needsSetup: false,
});

export const ollamaStatus = (): Promise<OllamaStatus> =>
  inTauri() ? invoke<OllamaStatus>('ollama_status') : Promise.resolve(mockStatus());

/** Quiet auto-start (installed but not running). Never installs. */
export const ollamaStart = (): Promise<OllamaStatus> =>
  inTauri() ? invoke<OllamaStatus>('ollama_start') : Promise.resolve(mockStatus());

export function ollamaSetupRun(
  opts: { reinstall?: boolean; repull?: boolean },
  onEvent: (e: SetupEvent) => void,
): Promise<void> {
  if (!inTauri()) return Promise.reject(new Error('Setup runs in the installed app, not the browser preview'));
  const channel = new Channel<SetupEvent>();
  channel.onmessage = onEvent;
  return invoke<void>('ollama_setup_run', {
    reinstall: !!opts.reinstall,
    repull: !!opts.repull,
    onEvent: channel,
  });
}

/** Validate a typed model name before pulling. Returns the trimmed name or an error message. */
export function validateModelName(raw: string): { model: string } | { error: string } {
  const model = raw.trim();
  if (!model) return { error: 'Type a model name first, e.g. qwen3:8b' };
  if (/\s/.test(model)) return { error: `"${model}" has spaces — model names look like qwen3:8b` };
  const provider = model.split(':')[0]?.toLowerCase();
  if (provider && ['anthropic', 'claude', 'google', 'gemini', 'groq', 'openai', 'chatgpt'].includes(provider) && model.includes(':')) {
    return { error: `${model} is a cloud model — it needs an API key below, not a pull` };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]*(:[A-Za-z0-9._-]+)?$/.test(model) || model.includes('..')) {
    return { error: `"${model}" is not a valid model name — try qwen3:8b` };
  }
  return { model };
}

/** Pull exactly this model via Ollama /api/pull, progress on the channel. No setup overlay. */
export function ollamaModelPull(model: string, onEvent: (e: SetupEvent) => void): Promise<void> {
  if (!inTauri()) return Promise.reject(new Error('Pulling runs in the installed app, not the browser preview'));
  const channel = new Channel<SetupEvent>();
  channel.onmessage = onEvent;
  return invoke<void>('ollama_model_pull', { model, onEvent: channel });
}

export const ollamaSetupCancel = (): Promise<void> =>
  inTauri() ? invoke<void>('ollama_setup_cancel') : Promise.resolve();
