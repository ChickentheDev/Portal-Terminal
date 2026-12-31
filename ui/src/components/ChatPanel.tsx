// AI chat panel + composer (v0.3.9 layout, Brad). UI only until dev4 wires Ollama:
// messages live in PortalShell state; "Send to terminal" writes through term_write.
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel } from '../glass';
import { useUi } from './uiContext';
import type { ChatMsg, Decision } from './preview';
import { modelLabel, skillsList, type AutoMode, type ChatAttachment, type ModelGroup, type Skill, type Snippet } from '../api';
import { ChatCard } from './ChatCards';
import { corner } from './corners';

// v0.3.9 slashcmds.js built-ins; the user's own snippets from Settings follow them.
const SLASH = [
  { name: 'review', description: 'Review the current uncommitted diff' },
  { name: 'commit-msg', description: 'Write a commit message from the diff' },
  { name: 'explain', description: 'Explain the last terminal command and its output' },
  { name: 'changelog', description: 'Draft a CHANGELOG entry from the diff' },
  { name: 'pr', description: 'Summarize a pull request — type /pr 12' },
];

const SUGGESTIONS = [
  'What is using the most disk space in my home folder?',
  'Show me my system info: OS, CPU, memory, and free disk space',
  'Find the 10 largest files in my Downloads folder',
];

interface Props {
  messages: ChatMsg[];
  working: boolean;
  draft: string;
  setDraft: (s: string) => void;
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  accessMode: AutoMode;
  onAccessMode: (m: AutoMode) => void;
  model: string;
  models: ModelGroup[];
  onModel: (m: string) => void;
  onStop: () => void;
  onSendToTerminal: (cmd: string) => void;
  onDecide: (id: number, d: Exclude<Decision, 'pending' | 'applied' | 'reverted' | 'kept'>) => void;
  onDiffAction?: (id: number, action: 'revert' | 'keep') => void;
  snippets: Snippet[];
  /** 0..1 while the panel animates open/closed */
  reveal: number;
}

export const ChatPanel = forwardRef<HTMLTextAreaElement, Props>(function ChatPanel(p, inputRef) {
  const ui = useUi();
  const scroll = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { const s = scroll.current; if (s) s.scrollTop = s.scrollHeight; }, [p.messages.length, p.working]);
  useEffect(() => { // auto-grow up to 8 lines
    const t = ta.current; if (!t) return;
    t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 180)}px`;
  }, [p.draft]);
  const [atts, setAtts] = useState<ChatAttachment[]>([]);
  const [menu, setMenu] = useState<'access' | 'model' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const send = () => { const t = p.draft.trim(); if ((t || atts.length) && !p.working) { p.onSend(t || 'Look at the attached file(s).', atts); setAtts([]); } };
  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const next: ChatAttachment[] = [];
    for (const f of Array.from(files).slice(0, 8)) {
      const text = await f.text().catch(() => '');
      next.push({ name: f.name, mime: f.type, data: text.slice(0, 30000) });
    }
    setAtts((a) => [...a, ...next]);
  };
  const ACCESS: { id: AutoMode; label: string; desc: string }[] = [
    { id: 'ask', label: 'Ask for approval', desc: 'Ask before every command, edit, or internet access' },
    { id: 'approve', label: 'Approve for me', desc: 'Auto-run safe actions, ask only on unsafe ones' },
    { id: 'full', label: 'Full-Access', desc: 'Unrestricted, never asks' },
  ];
  // Slash popup (v0.3.9): opens while the draft is a lone "/word".
  const slashQ = /^\/([\w-]*)$/.exec(p.draft)?.[1];
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => { skillsList().then((all) => setSkills(all.filter((s) => s.enabled))).catch(() => {}); }, [slashQ != null]);
  const items = useMemo(() => slashQ == null ? [] : [
    ...SLASH.map((c) => ({ ...c, builtin: true, note: '' })),
    ...skills.map((s) => ({ name: s.name, description: s.description.slice(0, 80), builtin: false, note: 'skill' })),
    ...p.snippets.map((s) => ({ name: s.name, description: s.prompt.slice(0, 80), builtin: false, note: 'your command' })),
  ].filter((c) => c.name.toLowerCase().startsWith(slashQ.toLowerCase())), [slashQ, p.snippets, skills]);
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const popup = items.length > 0 && dismissed !== p.draft;
  useEffect(() => setSel(0), [slashQ]);
  const accept = (name: string) => { p.setDraft(`/${name} `); setTimeout(() => ta.current?.focus(), 0); };
  return (
    <GlassPanel as="section" className="pt-chat" radius={corner('2xl')} tint={ui.panelTint} strength={1.1} frost={1.2} order={0}
      style={{ opacity: Math.min(1, p.reveal * 1.4) }} aria-label="Chat">
      <div className="pt-messages" ref={scroll}>
        {p.messages.length ? p.messages.map((m) => <ChatCard key={m.id} m={m} h={p} />) : (
          <div className="pt-hero">
            <h2>What should we do?</h2>
            <p>I can run commands and edit files in your working directory. I ask before each change.</p>
            {SUGGESTIONS.map((s) => (
              <GlassPanel key={s} as="button" className="pt-suggest" radius={corner('lg')} interactive order={1} tint={ui.chipTint} strength={0.8} bezel={9} shadow={0.18}
                onClick={() => p.onSend(s)}>{s}</GlassPanel>
            ))}
          </div>
        )}
      </div>
      <div className="pt-composer-wrap">
        {popup && (
          <GlassPanel className="pt-slash" radius={corner('lg')} tint={ui.modalTint} strength={0.9} frost={3.2} order={6} shadow={0.6} role="listbox" aria-label="Slash commands">
            {items.map((c, i) => (
              <div key={c.name} role="option" aria-selected={i === sel} className={`pt-slash-item ${i === sel ? 'sel' : ''}`}
                onMouseEnter={() => setSel(i)} onMouseDown={(e) => { e.preventDefault(); accept(c.name); }}>
                <span className="pt-slash-name">/{c.name}</span><span className="pt-slash-desc">{c.description}</span>{c.note && <span className="pt-note">{c.note}</span>}
              </div>
            ))}
            <div className="pt-palette-hint">↑↓ choose · Tab or Enter insert · Esc close</div>
          </GlassPanel>
        )}
        <GlassPanel className="pt-composer" focusRing radius={corner('xl')} tint="rgba(255,255,255,0.05)" strength={0.9} bezel={12} order={2} shadow={0.25}>
          {atts.length > 0 && (
            <div className="pt-atts">{atts.map((a, i) => (
              <span key={i} className="pt-att">{a.name}<button aria-label={`Remove ${a.name}`} onClick={() => setAtts(atts.filter((_, j) => j !== i))}>×</button></span>
            ))}</div>
          )}
          <textarea ref={(el) => { ta.current = el; if (typeof inputRef === 'function') inputRef(el); else if (inputRef) inputRef.current = el; }}
            rows={1} placeholder={p.working ? 'Working… press Stop to interrupt' : 'Ask for something to be done'} spellCheck value={p.draft}
            onChange={(e) => p.setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (popup) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(items.length - 1, x + 1)); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); return; }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); accept(items[sel].name); return; }
                if (e.key === 'Escape') { e.preventDefault(); setDismissed(p.draft); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            }} aria-label="Message" aria-autocomplete="list" aria-expanded={popup} />
          <div className="pt-composer-bar">
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            <button className="pt-bar-btn" aria-label="Attach files" title="Attach files" onClick={() => fileRef.current?.click()}>+</button>
            <div className="pt-menu-wrap">
              <button className={`pt-access ${p.accessMode}`} aria-haspopup="menu" aria-expanded={menu === 'access'}
                onClick={() => setMenu(menu === 'access' ? null : 'access')}>
                <span className="pt-access-dot" />{ACCESS.find((a) => a.id === p.accessMode)?.label} ▾
              </button>
              {menu === 'access' && (
                <GlassPanel className="pt-menu" radius={corner('lg')} tint={ui.modalTint} strength={0.9} frost={3.2} order={6} shadow={0.6} role="menu" aria-label="Access mode">
                  {ACCESS.map((a) => (
                    <button key={a.id} role="menuitemradio" aria-checked={p.accessMode === a.id}
                      className={`pt-menu-item ${p.accessMode === a.id ? 'sel' : ''}`}
                      onClick={() => { p.onAccessMode(a.id); setMenu(null); }}>
                      <span className="pt-menu-label">{a.label}{p.accessMode === a.id ? ' ✓' : ''}</span>
                      <span className="pt-menu-desc">{a.desc}</span>
                    </button>
                  ))}
                </GlassPanel>
              )}
            </div>
            <div className="pt-bar-spacer" />
            <div className="pt-menu-wrap">
              <button className="pt-model-btn" aria-haspopup="menu" aria-expanded={menu === 'model'}
                onClick={() => setMenu(menu === 'model' ? null : 'model')}>{modelLabel(p.model)} ▾</button>
              {menu === 'model' && (
                <GlassPanel className="pt-menu right" radius={corner('lg')} tint={ui.modalTint} strength={0.9} frost={3.2} order={6} shadow={0.6} role="menu" aria-label="Model">
                  {(p.models.length ? p.models : [{ label: 'Ollama (local)', models: [{ id: p.model, label: modelLabel(p.model) }] }]).map((g) => (
                    <div key={g.label}>
                      <div className="pt-menu-group">{g.label}</div>
                      {g.models.map((m) => (
                        <button key={m.id} role="menuitemradio" aria-checked={p.model === m.id}
                          className={`pt-menu-item ${p.model === m.id ? 'sel' : ''}`}
                          onClick={() => { p.onModel(m.id); setMenu(null); }}>
                          <span className="pt-menu-label">{m.label}{p.model === m.id ? ' ✓' : ''}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </GlassPanel>
              )}
            </div>
          <GlassPanel as="button" className={`pt-send ${p.working ? 'stop' : ''}`} radius={corner('pill')} interactive order={3} tint={ui.solidTint} strength={0.6} bezel={8} shadow={0.25}
            onClick={p.working ? p.onStop : send} aria-label={p.working ? 'Stop' : 'Send'} title={p.working ? 'Stop' : 'Send'}>
            {p.working
              ? <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="2" width="10" height="10" rx="1.5" /></svg>
              : <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>}
          </GlassPanel>
          </div>
        </GlassPanel>
        <div className="pt-hint">Enter to send, Shift+Enter for a new line. Commands run on this computer.</div>
      </div>
    </GlassPanel>
  );
});
