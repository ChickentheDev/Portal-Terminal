// Thin transport: real Tauri IPC when running inside the app, an in-browser
// mock when the UI is opened with plain `npm run dev` (lets Brad iterate on
// visuals without the Rust side).
import { Channel, invoke } from '@tauri-apps/api/core';

export const inTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export { Channel, invoke };
