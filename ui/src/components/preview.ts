// UI message model for the chat transcript (Brad). Wire types (ChatMessage, ChatEvent, ...) are
// Greg's, from ../api; these add UI-only ids and the approval/diff card states.

export type Decision = 'pending' | 'approved' | 'denied' | 'always' | 'applied' | 'reverted' | 'kept';
import type { DiffLine } from '../api';
export type { DiffLine };

export type ChatMsg =
  | { id: number; role: 'user'; text: string; context?: string }
  | { id: number; role: 'ai'; text: string; code?: string; working?: boolean; thinking?: string }
  | { id: number; role: 'cmd'; command: string; code: number | null; ms: number; output?: string }
  /** v0.3.9 command approval card: Run / Deny / Always run */
  | { id: number; role: 'approval'; command: string; state: Decision; callId?: string }
  /** v0.3.9 file write/edit approval card with diff: Apply / Deny / Always run */
  | { id: number; role: 'diff'; op: 'write' | 'edit'; path: string; lines: DiffLine[]; state: Decision; callId?: string; revertId?: string };
