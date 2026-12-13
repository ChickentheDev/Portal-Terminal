// Text clipboard. Inside the app this goes through tauri-plugin-clipboard-manager
// (capabilities: clipboard-manager:allow-read-text / allow-write-text only),
// because WebKitGTK's navigator.clipboard needs a user activation that a
// contextmenu event or a key handler does not give (Timmy's QA M3). In the
// browser preview it falls back to navigator.clipboard.
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { inTauri } from './transport';

export async function readClipboardText(): Promise<string> {
  if (inTauri()) return (await readText()) ?? '';
  return (await navigator.clipboard?.readText()) ?? '';
}

export async function writeClipboardText(text: string): Promise<void> {
  if (inTauri()) { await writeText(text); return; }
  await navigator.clipboard?.writeText(text);
}
