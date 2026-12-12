import { Channel, inTauri, invoke } from './transport';
import { createMockSession } from './mock';
import type { SessionId, SpawnResult, TermCreateArgs, TermEvent } from './types';

export interface TermHandlers {
  /** Raw output bytes, in order. */
  onData: (bytes: Uint8Array) => void;
  /** OSC 133 markers and exit, in stream order relative to onData. */
  onEvent: (ev: TermEvent) => void;
}

/** A live PTY session. */
export interface TermSession extends SpawnResult {
  write(data: string): void;
  writeBinary(data: string): void;
  resize(cols: number, rows: number): void;
  ack(bytes: number): void;
  cwd(): Promise<string | null>;
  kill(): Promise<boolean>;
}

function toBytes(msg: unknown): Uint8Array {
  if (msg instanceof ArrayBuffer) return new Uint8Array(msg);
  if (msg instanceof Uint8Array) return msg;
  if (Array.isArray(msg)) return Uint8Array.from(msg as number[]);
  if (typeof msg === 'string') return new TextEncoder().encode(msg);
  return new Uint8Array();
}

/** Spawn the user's shell (v0.3.9 `term:create`). */
export async function createTerminal(args: TermCreateArgs, h: TermHandlers): Promise<TermSession> {
  if (!inTauri()) return createMockSession(args, h);
  const onData = new Channel<ArrayBuffer>();
  onData.onmessage = (m) => h.onData(toBytes(m));
  const onEvent = new Channel<TermEvent>();
  onEvent.onmessage = (e) => h.onEvent(e);
  const res = await invoke<SpawnResult>('term_create', { args: { flowControl: true, ...args }, onData, onEvent });
  const id: SessionId = res.id;
  return {
    ...res,
    write: (data) => { void invoke('term_write', { id, data }).catch(() => {}); },
    writeBinary: (data) => {
      const bytes = Array.from(data, (c) => c.charCodeAt(0) & 0xff);
      void invoke('term_write_binary', { id, data: bytes }).catch(() => {});
    },
    resize: (cols, rows) => { void invoke('term_resize', { id, cols, rows }).catch(() => {}); },
    ack: (bytes) => { void invoke('term_ack', { id, bytes }).catch(() => {}); },
    cwd: () => invoke<string | null>('term_cwd', { id }).catch(() => null),
    kill: () => invoke<boolean>('term_kill', { id }),
  };
}

export const listTerminals = (): Promise<SessionId[]> => (inTauri() ? invoke('term_list') : Promise.resolve([]));

export const getTerminalCwd = (id: SessionId): Promise<string | null> =>
  inTauri() ? invoke<string | null>('term_cwd', { id }).catch(() => null) : Promise.resolve(null);
