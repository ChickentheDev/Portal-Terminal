// Browser-only mock PTY: a tiny line-echo "shell" so the UI renders and
// types without Tauri. Never used inside the app.
import type { TermHandlers, TermSession } from './terminal';
import type {
  AutoMode, AutoSettings, Chat, ChatAttachment, ChatEvent, ChatId, ChatMessage,
  ChatSummary, DiffLine, FileEntry, GitStatus, TermCreateArgs, ToolDecideArgs,
} from './types';

let next = 1;
export function createMockSession(_args: TermCreateArgs, h: TermHandlers): TermSession {
  const enc = new TextEncoder();
  const out = (s: string) => h.onData(enc.encode(s));
  const id = next++;
  let line = '';
  const prompt = () => { h.onEvent({ type: 'osc', event: { kind: 'A' } }); out('\x1b[1mmock\x1b[0m $ '); };
  setTimeout(() => { out('Portal Terminal UI preview (no Rust backend: run `npm run dev` at the repo root for the real app)\r\n'); prompt(); }, 0);
  return {
    id, shell: 'mock', pid: null, integrated: false,
    write(data) {
      for (const ch of data) {
        if (ch === '\r') {
          out('\r\n');
          if (line.trim()) {
            h.onEvent({ type: 'osc', event: { kind: 'E', command: line } });
            h.onEvent({ type: 'osc', event: { kind: 'C' } });
            out(`echo: ${line}\r\n`);
            h.onEvent({ type: 'osc', event: { kind: 'D', code: 0 } });
          }
          line = '';
          prompt();
        } else if (ch === '\x7f') {
          if (line) { line = line.slice(0, -1); out('\b \b'); }
        } else if (ch >= ' ') { line += ch; out(ch); }
      }
    },
    writeBinary() {},
    resize() {},
    ack() {},
    cwd: async () => _args.cwd || '/mock',
    kill: async () => { h.onEvent({ type: 'exit', code: 0 }); return true; },
  };
}

// ---- Planned chat / git / files / auto mocks (browser preview; Rust in dev3/dev4) ----

interface StoredChat {
  id: ChatId;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  /** Approval cards the running turn is waiting on (returned by chats_get). */
  pending: ChatEvent[];
}
interface ChatStore {
  chats: StoredChat[];
  seq: number;
  stops: Map<ChatId, () => void>;
  waiters: Map<string, (d: ToolDecideArgs) => void>;
}
const chats: ChatStore = { chats: [], seq: 1, stops: new Map(), waiters: new Map() };

const summary = (c: StoredChat): ChatSummary => ({ id: c.id, title: c.title, updatedAt: c.updatedAt });
const record = (c: StoredChat): Chat => ({
  id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt,
  messages: [...c.messages], pending: c.pending.map((e) => ({ ...e })),
});

export function mockChatsList(): Promise<ChatSummary[]> {
  return Promise.resolve([...chats.chats].sort((a, b) => b.updatedAt - a.updatedAt).map(summary));
}

export function mockChatsCreate(title = 'New chat'): Promise<ChatSummary> {
  const now = Date.now();
  const c: StoredChat = { id: `chat-${chats.seq++}-${now.toString(36)}`, title, createdAt: now, updatedAt: now, messages: [], pending: [] };
  chats.chats.unshift(c);
  return Promise.resolve(summary(c));
}

export function mockChatsGet(chatId: ChatId): Promise<Chat> {
  const c = chats.chats.find((x) => x.id === chatId);
  return c ? Promise.resolve(record(c)) : Promise.reject(new Error(`unknown chat: ${chatId}`));
}

export function mockChatsRename(chatId: ChatId, title: string): Promise<ChatSummary> {
  const c = chats.chats.find((x) => x.id === chatId);
  if (!c) return Promise.reject(new Error(`unknown chat: ${chatId}`));
  c.title = title;
  c.updatedAt = Date.now();
  return Promise.resolve(summary(c));
}

export function mockChatsDelete(chatId: ChatId): Promise<boolean> {
  const i = chats.chats.findIndex((x) => x.id === chatId);
  if (i < 0) return Promise.resolve(false);
  chats.stops.get(chatId)?.();
  chats.stops.delete(chatId);
  chats.chats.splice(i, 1);
  return Promise.resolve(true);
}

/** true if a running turn was stopped. */
export function mockChatStop(chatId: ChatId): Promise<boolean> {
  const stop = chats.stops.get(chatId);
  if (!stop) return Promise.resolve(false);
  stop();
  chats.stops.delete(chatId);
  return Promise.resolve(true);
}

export function mockToolDecide(args: ToolDecideArgs): Promise<void> {
  chats.waiters.get(args.id)?.(args);
  chats.waiters.delete(args.id);
  return Promise.resolve();
}

/** Fake working-tree changes; paths are relative to `cwd` with `/` and match `MOCK_TREE`. */
export function mockGitStatus(_args: { cwd: string }): Promise<GitStatus> {
  const files: GitStatus['files'] = [
    { path: 'README.md', status: 'M' },
    { path: 'src/api/types.ts', status: 'M' },
    { path: 'src/new-file.ts', status: '?' },
  ];
  return Promise.resolve({ branch: 'main', ahead: 1, behind: 0, dirty: files.length, files });
}

/**
 * The browser mock of the `Channel<ChatEvent>` that `chat_send` returns.
 * `@tauri-apps/api`'s `Channel` throws outside Tauri (it needs
 * `transformCallback`), so this is a plain object with the same surface the UI
 * uses: assign `onmessage`.
 */
export interface MockChatChannel { onmessage: (event: ChatEvent) => void }

/**
 * Starts a mock turn. Events are emitted on a later task, after the caller has
 * had the chance to attach `onmessage`. The mock agent streams a reply; asks
 * that mention run/build/test/ls/git raise a command approval, and
 * edit/change/fix/write raise a diff approval. Both wait for `tool_decide`, and
 * stay in `chats_get().pending` meanwhile.
 */
export function mockChatSend(args: { chatId: ChatId; text: string; attachments?: ChatAttachment[] }): MockChatChannel {
  const ch: MockChatChannel = { onmessage: () => {} };
  let stopped = false;
  const chat = chats.chats.find((c) => c.id === args.chatId);
  const emit = (e: ChatEvent) => { if (!stopped) ch.onmessage(e); };
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const waiting: string[] = [];
  chats.stops.set(args.chatId, () => {
    stopped = true;
    if (chat) chat.pending = [];
    for (const id of waiting) chats.waiters.get(id)?.({ id, decision: 'deny' });
  });
  if (chat) {
    chat.updatedAt = Date.now();
    chat.messages.push({ role: 'user', text: args.text });
  }
  const say = (text: string) => {
    const message: ChatMessage = { role: 'ai', text };
    emit({ type: 'message', message });
    if (chat && !stopped) { chat.messages.push(message); chat.updatedAt = Date.now(); }
  };
  const ask = async (event: Extract<ChatEvent, { type: 'approval' }>) => {
    chat?.pending.push(event);
    waiting.push(event.id);
    emit(event);
    const d = await new Promise<ToolDecideArgs>((res) => chats.waiters.set(event.id, res));
    if (chat) chat.pending = chat.pending.filter((e) => !(e.type === 'approval' && e.id === event.id));
    return d;
  };
  void (async () => {
    await wait(0); // let the caller attach onmessage first
    emit({ type: 'context', text: 'mock project context' });
    await wait(50);
    if (stopped) return;
    const intro = 'This is the mock agent; the real one arrives with dev4.';
    emit({ type: 'stream', delta: intro });
    if (/\b(build|run|test|ls|git)\b/i.test(args.text)) {
      const command = /git/i.test(args.text) ? 'git status --short' : 'cargo build --release';
      const d = await ask({ type: 'approval', id: `tool-${chats.seq++}`, kind: 'command', command });
      if (!stopped) {
        if (d.decision === 'approve') {
          emit({ type: 'running', command });
          await wait(300);
          emit({ type: 'running', command: null });
          const message: ChatMessage = { role: 'cmd', command, code: 0, ms: 300, output: 'mock output' };
          emit({ type: 'message', message });
          chat?.messages.push(message);
          say('Done. The command finished with exit code 0.');
        } else say('Okay, I skipped that command.');
      }
    } else if (/\b(edit|change|fix|write)\b/i.test(args.text)) {
      const lines: DiffLine[] = [
        { t: '@', s: '@@ -1,2 +1,2 @@' }, { t: '-', s: 'const mode = "old";' },
        { t: '+', s: 'const mode = "new";' }, { t: ' ', s: 'export default mode;' },
      ];
      const d = await ask({ type: 'approval', id: `tool-${chats.seq++}`, kind: 'edit', path: 'src/mode.ts', lines });
      if (!stopped) say(d.decision === 'approve' ? 'Applied the change to src/mode.ts.' : 'Okay, I left src/mode.ts alone.');
    } else say(intro);
    chats.stops.delete(args.chatId);
    emit({ type: 'done' });
  })();
  return ch;
}

// A tiny virtual tree so `files_list` can be expanded one level at a time.
const MOCK_TREE: Record<string, FileEntry[]> = {
  '': [
    { name: 'README.md', path: 'README.md', kind: 'file', size: 128 },
    { name: 'src', path: 'src', kind: 'dir' },
    { name: 'node_modules', path: 'node_modules', kind: 'dir', ignored: true },
  ],
  'src': [
    { name: 'main.rs', path: 'src/main.rs', kind: 'file', size: 2048 },
    { name: 'api', path: 'src/api', kind: 'dir' },
  ],
  'src/api': [
    { name: 'types.ts', path: 'src/api/types.ts', kind: 'file', size: 512 },
  ],
};

export function mockFilesList(args: { cwd: string; path?: string }): Promise<FileEntry[]> {
  const rel = (args.path ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const entries = MOCK_TREE[rel] ?? [];
  return Promise.resolve(entries.map((e) => ({ ...e })));
}

const AUTO_KEY = 'portal.mock.auto';
function readAuto(): AutoSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(AUTO_KEY) || 'null');
    if (raw && raw.mode === 'auto') return { mode: 'auto' };
  } catch { /* ignore */ }
  return { mode: 'ask' };
}

export function mockAutoGet(): Promise<AutoSettings> {
  return Promise.resolve(readAuto());
}

export function mockAutoSet(mode: AutoMode): Promise<AutoSettings> {
  const next: AutoSettings = { mode: mode === 'auto' ? 'auto' : 'ask' };
  localStorage.setItem(AUTO_KEY, JSON.stringify(next));
  return Promise.resolve(next);
}
