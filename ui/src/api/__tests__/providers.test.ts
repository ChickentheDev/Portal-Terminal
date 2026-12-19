import { describe, expect, it } from 'vitest';
import { modelGroups, modelLabel } from '../providers';

describe('cloud providers', () => {
  it('labels cloud models without the provider prefix', () => {
    expect(modelLabel('anthropic:claude-sonnet-4-5')).toBe('claude-sonnet-4-5');
    expect(modelLabel('groq:openai/gpt-oss-120b')).toBe('openai/gpt-oss-120b');
    expect(modelLabel('hermes3:8b')).toBe('hermes3:8b');
  });

  it('groups local first, cloud only with a key', () => {
    const groups = modelGroups(['hermes3:8b'], [
      { provider: 'anthropic', present: true, hint: '…a1b2' },
      { provider: 'gemini', present: false, hint: null },
      { provider: 'groq', present: false, hint: null },
      { provider: 'openai', present: true, hint: '…c3d4' },
    ]);
    expect(groups.map((g) => g.label)).toEqual(['Ollama (local)', 'Claude (Anthropic)', 'ChatGPT (OpenAI)']);
    expect(groups[1].models[0].id).toBe('anthropic:claude-sonnet-4-5');
  });
});
