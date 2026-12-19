// Cloud provider API keys (Claude, Gemini, Groq, ChatGPT). Keys are stored
// by the Rust side in <data_dir>/api-keys.json (0600) and never returned to
// the UI — status is present + last-4 hint only. Cloud models are stored in
// settings.model as `provider:model-id`; local Ollama models stay bare.
import { inTauri, invoke } from './transport';

export type ProviderId = 'anthropic' | 'gemini' | 'groq' | 'openai' | 'huggingface';

export interface ProviderDef {
  id: ProviderId;
  label: string;
  keyHint: string;
  models: string[];
}

export const PROVIDERS: ProviderDef[] = [
  { id: 'anthropic', label: 'Claude (Anthropic)', keyHint: 'sk-ant-…',
    models: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'] },
  { id: 'gemini', label: 'Gemini (Google)', keyHint: 'AIza…',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'] },
  { id: 'groq', label: 'Groq', keyHint: 'gsk_…',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'] },
  { id: 'openai', label: 'ChatGPT (OpenAI)', keyHint: 'sk-…',
    models: ['gpt-5', 'gpt-5-mini', 'gpt-4o'] },
];

export interface KeyStatus { provider: ProviderId; present: boolean; hint: string | null }
export interface KeyTest { ok: boolean; message: string }

/** `anthropic:claude-sonnet-4-5` -> display `claude-sonnet-4-5`. */
export function modelLabel(model: string): string {
  const i = model.indexOf(':');
  if (i > 0 && PROVIDERS.some((p) => p.id === model.slice(0, i))) return model.slice(i + 1);
  return model;
}

export interface ModelGroup { label: string; models: { id: string; label: string }[] }

/** Selector groups: Ollama local first, then each cloud provider with a key. */
export function modelGroups(localModels: string[], keys: KeyStatus[]): ModelGroup[] {
  const groups: ModelGroup[] = [
    { label: 'Ollama (local)', models: localModels.map((m) => ({ id: m, label: m })) },
  ];
  for (const p of PROVIDERS) {
    if (keys.find((k) => k.provider === p.id)?.present) {
      groups.push({ label: p.label, models: p.models.map((m) => ({ id: `${p.id}:${m}`, label: m })) });
    }
  }
  return groups;
}

// Browser preview: in-memory only, nothing persisted.
const mockKeys = new Map<ProviderId, string>();
const mockStatus = (): KeyStatus[] => PROVIDERS.map((p) => ({
  provider: p.id,
  present: mockKeys.has(p.id),
  hint: mockKeys.has(p.id) ? `…${mockKeys.get(p.id)!.slice(-4)}` : null,
}));

export const providerKeysStatus = (): Promise<KeyStatus[]> =>
  inTauri() ? invoke<KeyStatus[]>('provider_keys_status') : Promise.resolve(mockStatus());

export const providerKeySet = (provider: ProviderId, key: string): Promise<KeyStatus> =>
  inTauri()
    ? invoke<KeyStatus>('provider_key_set', { provider, key })
    : Promise.resolve((mockKeys.set(provider, key), mockStatus().find((k) => k.provider === provider)!));

export const providerKeyRemove = (provider: ProviderId): Promise<KeyStatus> =>
  inTauri()
    ? invoke<KeyStatus>('provider_key_remove', { provider })
    : Promise.resolve((mockKeys.delete(provider), mockStatus().find((k) => k.provider === provider)!));

export const providerKeyTest = (provider: ProviderId): Promise<KeyTest> =>
  inTauri()
    ? invoke<KeyTest>('provider_key_test', { provider })
    : Promise.resolve({ ok: mockKeys.has(provider), message: mockKeys.has(provider) ? 'Key saved (browser preview — not tested).' : 'No key saved yet.' });
