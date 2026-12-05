// Browser-only mock PTY: a tiny line-echo "shell" so the UI renders and
// types without Tauri. Never used inside the app.
import { Channel } from './transport';
import type { TermHandlers, TermSession } from './terminal';
import type {
  ChatAttachment, ChatEvent, ChatId, ChatSummary, GitStatus, TermCreateArgs, ToolDecideArgs,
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
    kill: async () => { h.onEvent({ type: 'exit', code: 0 }); return true; },
  };
}

// ---- Planned chat / git mocks (browser preview; Rust lands in dev3/dev4) ----

interface ChatStore {
  chats: ChatSummary[];
  seq: number;
  stops: Map<ChatId, () => void>;
  waiters: Map<string, (d: ToolDecideArgs) => void>;
}
const chats: ChatStore = { chats: [], seq: 1, stops: new Map(), waiters: new Map() };

export function mockChatsList(): Promise<ChatSummary[]> {
  return Promise.resolve([...chats.chats].sort((a, b) => b.updatedAt - a.updatedAt));
}

export function mockChatsCreate(title = 'New chat'): Promise<ChatSummary> {
  const c: ChatSummary = { id: `chat-${chats.seq++}-${Date.now().toString(36)}`, title, updatedAt: Date.now() };
  chats.chats.unshift(c);
  return Promise.resolve(c);
}

export function mockChatStop(chatId: ChatId): Promise<void> {
  chats.stops.get(chatId)?.();
  chats.stops.delete(chatId);
  return Promise.resolve();
}

export function mockToolDecide(args: ToolDecideArgs): Promise<void> {
  chats.waiters.get(args.id)?.(args);
  chats.waiters.delete(args.id);
  return Promise.resolve();
}

export function mockGitStatus(_args: { cwd: string }): Promise<GitStatus> {
  return Promise.resolve({ branch: 'main', ahead: 0, behind: 0, dirty: 0, files: [] });
}

/** Returns a Channel and starts a short mock stream (context → stream → message → done). */
export function mockChatSend(args: { chatId: ChatId; text: string; attachments?: ChatAttachment[] }): Channel<ChatEvent> {
  const ch = new Channel<ChatEvent>();
  let stopped = false;
  chats.stops.set(args.chatId, () => { stopped = true; });
  const chat = chats.chats.find((c) => c.id === args.chatId);
  if (chat) chat.updatedAt = Date.now();
  const emit = (e: ChatEvent) => { if (!stopped) ch.onmessage?.(e); };
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  void (async () => {
    emit({ type: 'context', text: 'mock project context' });
    await wait(50);
    const text = 'This is the mock agent; the real one arrives with dev4.';
    emit({ type: 'stream', delta: text });
    emit({ type: 'message', message: { role: 'ai', text } });
    chats.stops.delete(args.chatId);
    emit({ type: 'done' });
  })();
  return ch;
}
