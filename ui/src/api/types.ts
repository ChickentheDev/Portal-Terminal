/**
 * Portal Terminal command/event contract — TypeScript mirror of the Rust side.
 *
 * Rust sources of truth:
 *   src-tauri/src/commands.rs        (command names, args, TermEvent)
 *   crates/portal-core/src/pty.rs    (SpawnResult)
 *   crates/portal-core/src/osc133.rs (OscEvent)
 *   crates/portal-core/src/settings.rs (Settings)
 *
 * Keep both sides in sync; ARCHITECTURE.md §5 lists every command, the
 * v0.3.9 IPC channel it replaces, and the milestone it lands in.
 */

/** PTY session id (v0.3.9 used the strings "1", "2", ...). */
export type SessionId = number;

/** `term_create` args (v0.3.9 `term:create` opts). */
export interface TermCreateArgs {
  cols: number;
  rows: number;
  /** Starting directory; the backend falls back to $HOME when missing. */
  cwd?: string | null;
  /** Shell a restored tab had; used only if it still exists. */
  shell?: string | null;
  /** Ack-based backpressure (default true). When on, call `termAck`. */
  flowControl?: boolean;
}

/** `term_create` result (v0.3.9 returned `{ id, shell }`). */
export interface SpawnResult {
  id: SessionId;
  shell: string;
  pid: number | null;
  /** True when the bash/zsh/fish OSC 133 integration was injected. */
  integrated: boolean;
}

/** OSC 133 marker, same shape as v0.3.9 `term-osc` minus the `id`. */
export type OscEvent =
  | { kind: 'A' } // prompt start
  | { kind: 'B' } // prompt end / input start
  | { kind: 'C' } // command output start
  | { kind: 'D'; code: number | null } // command finished
  | { kind: 'E'; command: string }; // command line (unescaped)

/** JSON events on the per-session event channel. */
export type TermEvent =
  | { type: 'osc'; event: OscEvent }
  | { type: 'exit'; code: number | null };

/** Output bytes arrive on a separate raw channel as ArrayBuffer frames. */
export type TermDataFrame = ArrayBuffer;

export interface Snippet { name: string; prompt: string }

export type Layout = 'stacked' | 'side';
export type GlassMode = 'auto' | 'on' | 'off';

/** v0.3.9 settings.json (camelCase keys, unknown keys preserved by Rust). */
export interface Settings {
  host: string;
  model: string;
  ctx: number;
  maxSteps: number;
  timeout: number;
  theme: 'dark' | 'light' | 'warp-dark' | 'dracula' | 'nord' | 'solarized-dark' | 'one-dark';
  accent: string;
  termFontFamily: 'system' | 'jetbrains' | 'fira' | 'plex';
  chatFontFamily: 'system' | 'jetbrains' | 'fira' | 'plex';
  chatFont: number;
  startDir: string;
  instructions: string;
  snippets: Snippet[];
  termFont: number;
  shell: string;
  autoOllama: boolean;
  nanoComplete: boolean;
  shellIntegration: boolean;
  projectContext: boolean;
  fallbackEnabled: boolean;
  fallback: string[] | null;
  /** v0.4: 'stacked' (v0.3.9, chat above terminal) | 'side' (side by side). */
  layout: Layout;
  /** v0.4: 'auto' (UI falls back to plain when perf is bad) | 'on' | 'off'. */
  glass: GlassMode;
  [extra: string]: unknown;
}

export interface AppInfo {
  version: string;
  coreVersion: string;
  platform: string;
  dataDir: string;
  defaultShell: string;
  shellIntegrationDir: string | null;
  /** From PORTAL_START_VIEW; used only when no view is persisted yet. */
  startView: 'chat' | 'split' | 'term' | null;
  /** From PORTAL_RENDERER: forces the xterm renderer (QA/bench). */
  renderer: 'webgl' | 'canvas' | 'dom' | null;
  /** false = software GL only (no GPU render node); xterm then skips WebGL. */
  hardwareGl: boolean;
}

/** Command name -> [args, result]. One place to see the whole surface. */
export interface Commands {
  app_info: [Record<string, never>, AppInfo];
  settings_get: [Record<string, never>, Settings];
  /** Shallow patch -> normalized, saved settings. `null` resets a key. */
  settings_set: [{ patch: Partial<Settings> }, Settings];
  term_create: [{ args: TermCreateArgs; onData: unknown; onEvent: unknown }, SpawnResult];
  term_write: [{ id: SessionId; data: string }, void];
  term_write_binary: [{ id: SessionId; data: number[] }, void];
  term_resize: [{ id: SessionId; cols: number; rows: number }, void];
  term_kill: [{ id: SessionId }, boolean];
  term_ack: [{ id: SessionId; bytes: number }, void];
  term_list: [Record<string, never>, SessionId[]];
  /** Page zoom factor, clamped 0.25..5; returns the applied factor. */
  ui_set_zoom: [{ factor: number }, number];
}
