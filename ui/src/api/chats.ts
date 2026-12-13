// Wrappers for planned dev3/dev4 commands. Rust is not wired yet; inside the
// app these invokes will fail until those milestones, so the UI should keep
// its own stubs until then. Outside Tauri, the in-memory mocks in mock.ts run.
import { Channel, inTauri, invoke } from './transport';
import {
  mockAutoGet, mockAutoSet, mockChatSend, mockChatStop, mockChatsCreate,
  mockChatsDelete, mockChatsGet, mockChatsList, mockChatsRename, mockGitStatus, mockToolDecide,
} from './mock';
import type {
  AutoMode, AutoSettings, Chat, ChatAttachment, ChatEvent, ChatId, ChatSummary, GitStatus, ToolDecideArgs,
} from './types';

export const chatsList = (): Promise<ChatSummary[]> =>
  inTauri() ? invoke('chats_list') : mockChatsList();

export const chatsCreate = (title?: string): Promise<ChatSummary> =>
  inTauri() ? invoke('chats_create', { title }) : mockChatsCreate(title);

export const chatsGet = (args: { chatId: ChatId }): Promise<Chat> =>
  inTauri() ? invoke('chats_get', args) : mockChatsGet(args.chatId);

export const chatsRename = (args: { chatId: ChatId; title: string }): Promise<ChatSummary> =>
  inTauri() ? invoke('chats_rename', args) : mockChatsRename(args.chatId, args.title);

export const chatsDelete = (args: { chatId: ChatId }): Promise<boolean> =>
  inTauri() ? invoke('chats_delete', args) : mockChatsDelete(args.chatId);

/** Starts a turn. Events arrive on the returned Channel (stream|message|approval|…). */
export function chatSend(args: { chatId: ChatId; text: string; attachments?: ChatAttachment[] }): Channel<ChatEvent> {
  // Outside Tauri `new Channel()` throws, so the browser mock hands back a plain
  // `{ onmessage }` object; callers only assign `onmessage`.
  if (!inTauri()) return mockChatSend(args) as unknown as Channel<ChatEvent>;
  const onEvent = new Channel<ChatEvent>();
  void invoke('chat_send', { ...args, onEvent }).catch((err: unknown) => {
    onEvent.onmessage?.({ type: 'error', message: String(err) });
    onEvent.onmessage?.({ type: 'done' });
  });
  return onEvent;
}

/** true if a running turn was stopped. */
export const chatStop = (args: { chatId: ChatId }): Promise<boolean> =>
  inTauri() ? invoke('chat_stop', args) : mockChatStop(args.chatId);

export const toolDecide = (args: ToolDecideArgs): Promise<void> =>
  inTauri() ? invoke('tool_decide', { id: args.id, decision: args.decision, remember: args.remember }) : mockToolDecide(args);

export const gitStatus = (args: { cwd: string }): Promise<GitStatus> =>
  inTauri() ? invoke('git_status', args) : mockGitStatus(args);

/**
 * Ask-first vs auto-run. Default is `ask`.
 *
 * Auto mode never skips a safety-filter hit: the backend still emits an
 * `approval` ChatEvent, and the UI must never auto-approve that card itself.
 * Only an explicit `tool_decide` from the user (or a remembered allow) proceeds.
 */
export const autoGet = (): Promise<AutoSettings> =>
  inTauri() ? invoke('auto_get') : mockAutoGet();

export const autoSet = (args: { mode: AutoMode }): Promise<AutoSettings> =>
  inTauri() ? invoke('auto_set', { mode: args.mode }) : mockAutoSet(args.mode);
