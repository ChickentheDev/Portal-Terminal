import { describe, expect, it } from 'vitest';
import { formatBytes, progressText, stepIndex, validateModelName } from '../ollama';
import { mockSetupView } from '../../components/OllamaSetup';

describe('ollama setup formatting', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(340 * 1024 * 1024)).toBe('340.0 MB');
    expect(formatBytes(4.7 * 1024 ** 3)).toBe('4.7 GB');
  });

  it('progress text with and without total', () => {
    expect(progressText(1024 ** 3, 4.7 * 1024 ** 3)).toBe('1.0 GB of 4.7 GB');
    expect(progressText(2048, null)).toBe('2 KB');
    expect(progressText(null, 100)).toBeNull();
  });

  it('step order matches the overlay checklist', () => {
    expect(stepIndex('install')).toBeLessThan(stepIndex('start'));
    expect(stepIndex('start')).toBeLessThan(stepIndex('pull'));
    expect(stepIndex('pull')).toBeLessThan(stepIndex('ready'));
  });

  it('typed model pull validation', () => {
    expect(validateModelName('  qwen3:8b ')).toEqual({ model: 'qwen3:8b' });
    expect(validateModelName('llama3.1')).toEqual({ model: 'llama3.1' });
    expect(validateModelName('hf.co/user/repo:Q4_K_M')).toEqual({ model: 'hf.co/user/repo:Q4_K_M' });
    expect(validateModelName('')).toHaveProperty('error');
    expect(validateModelName('   ')).toHaveProperty('error');
    expect(validateModelName('qwen 3')).toHaveProperty('error');
    expect(validateModelName('anthropic:claude-sonnet-4-5')).toHaveProperty('error');
  });

  it('mock views cover consent/installing/pulling/error', () => {
    expect(mockSetupView('consent')?.phase).toBe('consent');
    expect(mockSetupView('installing')?.step).toBe('install');
    expect(mockSetupView('pulling')?.percent).toBeGreaterThan(50);
    expect(mockSetupView('error')?.error).toContain('no space');
    expect(mockSetupView('nope')).toBeNull();
  });
});
