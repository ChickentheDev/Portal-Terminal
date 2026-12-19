// Hugging Face GGUF search/download. Rust downloads the .gguf with
// progress, then `ollama create` imports it into the local model list.
import { Channel, inTauri, invoke } from './transport';

export interface HfModel { id: string; downloads: number; likes: number }
export interface HfFile { name: string; size: number | null }

export type HfEvent =
  | { type: 'progress'; label: string; percent: number; completedBytes: number; totalBytes: number | null }
  | { type: 'done'; model: string }
  | { type: 'error'; message: string }
  | { type: 'cancelled' };

export const hfSearch = (query: string): Promise<HfModel[]> =>
  inTauri() ? invoke<HfModel[]>('hf_search', { query }) : Promise.resolve([
    { id: 'Qwen/Qwen2.5-7B-Instruct-GGUF', downloads: 123456, likes: 789 },
    { id: 'bartowski/Llama-3.2-3B-Instruct-GGUF', downloads: 65432, likes: 321 },
  ]);

export const hfFiles = (repo: string): Promise<HfFile[]> =>
  inTauri() ? invoke<HfFile[]>('hf_files', { repo }) : Promise.resolve([
    { name: 'model-Q4_K_M.gguf', size: 4_700_000_000 },
    { name: 'model-Q8_0.gguf', size: 8_100_000_000 },
  ]);

export function hfDownload(repo: string, file: string): Channel<HfEvent> {
  const channel = new Channel<HfEvent>();
  if (inTauri()) {
    void invoke('hf_download', { repo, file, onEvent: channel });
  } else {
    let pct = 0;
    const tick = () => {
      pct += 20;
      if (pct < 100) {
        channel.onmessage({ type: 'progress', label: `Downloading ${file}`, percent: pct * 0.9, completedBytes: pct * 47_000_000, totalBytes: 4_700_000_000 });
        setTimeout(tick, 300);
      } else {
        channel.onmessage({ type: 'done', model: 'model-q4_k_m' });
      }
    };
    setTimeout(tick, 300);
  }
  return channel;
}

export const hfCancel = (): Promise<void> =>
  inTauri() ? invoke<void>('hf_cancel') : Promise.resolve();
