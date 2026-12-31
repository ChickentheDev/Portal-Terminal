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
  term_cwd: [{ id: SessionId }, string | null];
  session_get: [Record<string, never>, SessionState | null];
  session_set: [{ session: SessionState }, boolean];
  /** Page zoom factor, clamped 0.25..5; returns the applied factor. */
  ui_set_zoom: [{ factor: number }, number];
  /** First-run Ollama/Hermes setup (ollama_setup.rs). */
  ollama_status: [Record<string, never>, import('./ollama').OllamaStatus];
  ollama_start: [Record<string, never>, import('./ollama').OllamaStatus];
  ollama_setup_run: [{ reinstall: boolean; repull: boolean; onEvent: unknown }, void];
  ollama_setup_cancel: [Record<string, never>, void];
  ollama_model_pull: [{ model: string; onEvent: unknown }, void];
  hotfix_status: [Record<string, never>, import('./hotfix').HotfixStatus];
  hotfix_check: [Record<string, never>, import('./hotfix').HotfixCheck];

  // ---- chat/git/files/auto (src-tauri/src/chat.rs) ----
  chats_list: [Record<string, never>, ChatSummary[]];
  chats_create: [{ title?: string }, ChatSummary];
  chats_get: [{ chatId: ChatId }, Chat];
  chats_rename: [{ chatId: ChatId; title: string }, ChatSummary];
  chats_delete: [{ chatId: ChatId }, boolean];
  /** IPC takes `onEvent: Channel<ChatEvent>`; the TS wrapper returns that channel. */
  chat_send: [{ chatId: ChatId; text: string; attachments?: ChatAttachment[]; onEvent: unknown }, void];
  /** true if a running turn was stopped. */
  chat_stop: [{ chatId: ChatId }, boolean];
  tool_decide: [ToolDecideArgs, void];
  git_status: [{ cwd: string }, GitStatus];
  /** One directory level (lazy: expand a dir by calling again with its path). */
  files_list: [{ cwd: string; path?: string }, FileEntry[]];
  auto_get: [Record<string, never>, AutoSettings];
  auto_set: [{ mode: AutoMode }, AutoSettings];
  /** Open a Portal Terminal release URL in the system browser (restricted). */
  open_url: [{ url: string }, boolean];
}

// ---------------------------------------------------------------------------
// Chat/git/files/auto types (Rust: src-tauri/src/chat.rs).
// ---------------------------------------------------------------------------

/** Chat id (stable string, e.g. a UUID or `chat-<n>`). */
export type ChatId = string;

/** Tool-call / approval id, unique per pending card. */
export type ToolId = string;

export interface ChatSummary {
  id: ChatId;
  title: string;
  /** Epoch milliseconds. */
  updatedAt: number;
}

/** Full chat record returned by `chats_get`. */
export interface Chat extends ChatSummary {
  createdAt: number;
  messages: ChatMessage[];
  /**
   * Unresolved approval cards (`ChatEvent` of type `approval`, in the order they
   * were raised) so reopening a chat while a turn waits on the user restores
   * them. Answer each with `tool_decide`. Empty when nothing is waiting.
   */
  pending: ChatEvent[];
}

export interface ChatAttachment {
  name: string;
  mime?: string;
  /** Optional inline payload (data URL or base64). */
  data?: string;
}

export type DiffLineKind = '@' | '+' | '-' | ' ';
export interface DiffLine { t: DiffLineKind; s: string }

/** Assistant/user/command messages on the chat transcript (id is UI-assigned). */
export type ChatMessage =
  | { role: 'user'; text: string; context?: string }
  | { role: 'ai'; text: string; code?: string; working?: boolean; thinking?: string }
  | { role: 'cmd'; command: string; code: number | null; ms: number; output?: string }
  /** Post-edit diff card (all modes) with per-file revert. */
  | { role: 'diff'; op: 'write' | 'edit'; path: string; lines: DiffLine[]; state: 'applied' | 'reverted' | 'kept'; revertId?: string };

/** Events on the `chat_send` Channel, in stream order. */
export type ChatEvent =
  | { type: 'context'; text: string }
  | { type: 'stream'; delta: string }
  | { type: 'message'; message: ChatMessage }
  | { type: 'approval'; id: ToolId; kind: 'command'; command: string }
  | { type: 'approval'; id: ToolId; kind: 'edit' | 'write'; path: string; lines: DiffLine[] }
  | { type: 'running'; command: string | null }
  | { type: 'fallback'; model: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

export type ToolDecision = 'approve' | 'deny';
export interface ToolDecideArgs {
  id: ToolId;
  decision: ToolDecision;
  remember?: boolean;
}

export type GitFileStatus = 'M' | 'A' | 'D' | 'R' | '?';
/** `path` is relative to the `cwd` passed to `git_status`, with `/` separators on every OS. */
export interface GitFile { path: string; status: GitFileStatus }
/** `dirty` is the number of changed files (`files.length`). */
export interface GitStatus {
  branch: string;
  ahead: number;
  behind: number;
  dirty: number;
  files: GitFile[];
}

/** One entry from `files_list` (a single directory; not a recursive tree). */
export interface FileEntry {
  name: string;
  /**
   * Path relative to the `cwd` passed to `files_list`, with `/` separators on
   * every OS (the same form as `GitFile.path`, so the two can be matched).
   * Pass it back as `path` to expand a directory.
   */
  path: string;
  kind: 'file' | 'dir';
  size?: number;
  ignored?: boolean;
}

/** Ask-first (default) vs auto-run. */
export type AutoMode = 'ask' | 'approve' | 'full';
export interface AutoSettings { mode: AutoMode }

/** One saved terminal tab in `session.json` (split partners are never saved). */
export interface SavedTab {
  cwd: string;
  shell: string;
  /** Optional live PTY session id (sent to Rust for close-time cwd flush; never written to disk). */
  termId?: number;
}

/** Tab restore state (`session_get` / `session_set`, v0.3.9 `session.json` format). */
export interface SessionState {
  version: number;
  chatId: string;
  tabs: SavedTab[];
  activeTab: number;
  updated: number;
}
