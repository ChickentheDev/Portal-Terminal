// Pure reducer for chat_send Channel events -> transcript messages.
//
// Backend contract (src-tauri/src/chat.rs): a turn streams `stream` deltas,
// then sends the SAME full text once as a final `message`, then `done`.
// The final message must REPLACE the streamed placeholder, never append a
// second copy. (Regression 2026-12-19: onChatEvent nulled streamId before
// the `message` case read it, so the dedupe never fired and every reply
// rendered twice. The stop button had the same bug: it nulled streamId, so
// the backend's partial-reply `message` appended beside the partial stream.)
import type { ChatEvent } from '../api';
import type { ChatMsg } from './preview';

export interface ChatStreamState {
  messages: ChatMsg[];
  /** id of the in-progress streamed ai message, null between segments */
  streamId: number | null;
}

export function applyChatEvent(
  state: ChatStreamState,
  e: ChatEvent,
  nextId: () => number,
): ChatStreamState {
  const { messages, streamId } = state;
  switch (e.type) {
    case 'context': {
      const i = messages.map((m) => m.role).lastIndexOf('user');
      if (i < 0) return state;
      return { streamId, messages: messages.map((m, j) => (j === i && m.role === 'user' ? { ...m, context: e.text } : m)) };
    }
    case 'stream': {
      if (streamId === null) {
        const id = nextId();
        return { streamId: id, messages: [...messages, { id, role: 'ai', text: e.delta }] };
      }
      return { streamId, messages: messages.map((m) => (m.id === streamId && m.role === 'ai' ? { ...m, text: m.text + e.delta } : m)) };
    }
    case 'message': {
      // Final message after streaming: replace the placeholder in place.
      if (e.message.role === 'ai' && streamId !== null) {
        return {
          streamId: null,
          messages: messages.map((m) => (m.id === streamId && m.role === 'ai' ? { ...m, ...e.message, id: streamId } : m)),
        };
      }
      return { streamId: null, messages: [...messages, { ...e.message, id: nextId() } as ChatMsg] };
    }
    case 'approval': {
      const card: ChatMsg = e.kind === 'command'
        ? { id: nextId(), role: 'approval', command: e.command, state: 'pending', callId: e.id }
        : { id: nextId(), role: 'diff', op: e.kind, path: e.path, lines: e.lines, state: 'pending', callId: e.id };
      // Segment boundary: any later stream starts a fresh message.
      return { streamId: null, messages: [...messages, card] };
    }
    case 'error':
      return { streamId: null, messages: [...messages, { id: nextId(), role: 'ai', text: `Error: ${e.message}` }] };
    case 'done':
      return { streamId: null, messages };
    default:
      return state; // running / fallback: working indicator covers it
  }
}
