// Wrappers for planned dev3/dev4 commands. Rust is not wired yet; inside the
// app these invokes will fail until those milestones, so the UI should keep
// its own stubs until then. Outside Tauri, the in-memory mocks in mock.ts run.
import { Channel, inTauri, invoke } from './transport';
import {
  mockChatSend, mockChatStop, mockChatsCreate, mockChatsList, mockGitStatus, mockToolDecide,
} from './mock';
import type { ChatAttachment, ChatEvent, ChatId, ChatSummary, GitStatus, ToolDecideArgs } from './types';

export const chatsList = (): Promise<ChatSummary[]> =>
  inTauri() ? invoke('chats_list') : mockChatsList();

export const chatsCreate = (title?: string): Promise<ChatSummary> =>
  inTauri() ? invoke('chats_create', { title }) : mockChatsCreate(title);

/** Starts a turn. Events arrive on the returned Channel (stream|message|approval|…). */
export function chatSend(args: { chatId: ChatId; text: string; attachments?: ChatAttachment[] }): Channel<ChatEvent> {
  if (!inTauri()) return mockChatSend(args);
  const onEvent = new Channel<ChatEvent>();
  void invoke('chat_send', { ...args, onEvent }).catch((err: unknown) => {
    onEvent.onmessage?.({ type: 'error', message: String(err) });
    onEvent.onmessage?.({ type: 'done' });
  });
  return onEvent;
}

export const chatStop = (args: { chatId: ChatId }): Promise<void> =>
  inTauri() ? invoke('chat_stop', args) : mockChatStop(args.chatId);

export const toolDecide = (args: ToolDecideArgs): Promise<void> =>
  inTauri() ? invoke('tool_decide', { id: args.id, decision: args.decision, remember: args.remember }) : mockToolDecide(args);

export const gitStatus = (args: { cwd: string }): Promise<GitStatus> =>
  inTauri() ? invoke('git_status', args) : mockGitStatus(args);
