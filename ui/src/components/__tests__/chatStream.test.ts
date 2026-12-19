import { describe, expect, it } from 'vitest';
import { applyChatEvent, type ChatStreamState } from '../chatStream';
import type { ChatEvent } from '../../api';

function run(events: ChatEvent[], initial: ChatStreamState = { messages: [], streamId: null }) {
  let seq = 1000;
  let state = initial;
  for (const e of events) state = applyChatEvent(state, e, () => seq++);
  return state;
}

const aiTexts = (s: ChatStreamState) =>
  s.messages.filter((m) => m.role === 'ai').map((m) => (m.role === 'ai' ? m.text : ''));

describe('chat stream reducer (double-output regression, 2026-12-19)', () => {
  it('streamed reply + final message renders once', () => {
    const s = run([
      { type: 'stream', delta: 'Hello! ' },
      { type: 'stream', delta: "It's nice to meet you." },
      { type: 'message', message: { role: 'ai', text: "Hello! It's nice to meet you." } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(["Hello! It's nice to meet you."]);
    expect(s.streamId).toBeNull();
  });

  it('stop/partial: final partial message replaces the partial stream', () => {
    // Stop does not clear streamId in PortalShell; backend then sends the
    // partial reply as the final message, followed by done.
    const s = run([
      { type: 'stream', delta: 'Partial ans' },
      { type: 'message', message: { role: 'ai', text: 'Partial ans' } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(['Partial ans']);
  });

  it('non-streamed final message still appends', () => {
    const s = run([
      { type: 'message', message: { role: 'ai', text: 'Done.' } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(['Done.']);
  });

  it('second turn does not append into the first reply', () => {
    const s = run([
      { type: 'stream', delta: 'One' },
      { type: 'message', message: { role: 'ai', text: 'One' } },
      { type: 'done' },
      { type: 'stream', delta: 'Two' },
      { type: 'message', message: { role: 'ai', text: 'Two' } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(['One', 'Two']);
  });

  it('error after partial stream keeps partial and clears streamId', () => {
    const s = run([
      { type: 'stream', delta: 'Half' },
      { type: 'error', message: 'boom' },
      { type: 'done' },
      { type: 'stream', delta: 'Next' },
      { type: 'message', message: { role: 'ai', text: 'Next' } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(['Half', 'Error: boom', 'Next']);
  });

  it('approval card is a segment boundary for later streams', () => {
    const s = run([
      { type: 'stream', delta: 'Intro' },
      { type: 'approval', id: 'tool-1', kind: 'command', command: 'git status' },
      { type: 'message', message: { role: 'cmd', command: 'git status', code: 0, ms: 1 } },
      { type: 'stream', delta: 'After' },
      { type: 'message', message: { role: 'ai', text: 'After' } },
      { type: 'done' },
    ]);
    expect(aiTexts(s)).toEqual(['Intro', 'After']);
    expect(s.messages.map((m) => m.role)).toEqual(['ai', 'approval', 'cmd', 'ai']);
  });
});
