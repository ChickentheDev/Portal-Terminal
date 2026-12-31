// v0.3.9 chat cards on glass (Brad): messages, command result, command approval,
// file write/edit diff approval, project-context and thinking disclosures. UI only.
import { useState } from 'react';
import type { ChatMsg, Decision } from './preview';
import { CopyButton } from './controls';


export interface CardHandlers {
  onSendToTerminal: (cmd: string) => void;
  onDecide: (id: number, d: Exclude<Decision, 'pending' | 'applied' | 'reverted' | 'kept'>) => void;
  onDiffAction?: (id: number, action: 'revert' | 'keep') => void;
}

function DecisionRow({ id, state, yes, onDecide }: { id: number; state: Decision; yes: string; onDecide: CardHandlers['onDecide'] }) {
  if (state !== 'pending') {
    const label = state === 'denied' ? 'Denied' : state === 'always' ? 'Always run · approved' : yes === 'Apply' ? 'Applied' : 'Approved';
    return <div className={`pt-decided ${state === 'denied' ? 'bad' : 'ok'}`}>{label}</div>;
  }
  return (
    <div className="pt-approve">
      <button className="pt-btn solid" onClick={() => onDecide(id, 'approved')}>{yes}</button>
      <button className="pt-btn" onClick={() => onDecide(id, 'denied')}>Deny</button>
      <button className="pt-btn" onClick={() => onDecide(id, 'always')}>Always run</button>
    </div>
  );
}

function CmdCard({ m, h }: { m: Extract<ChatMsg, { role: 'cmd' }>; h: CardHandlers }) {
  const [all, setAll] = useState(false);
  const lines = (m.output ?? '').split('\n');
  const long = lines.length > 12;
  return (
    <div className={`pt-cmd ${m.code ? 'bad' : ''}`}>
      <div className="pt-cmd-head">
        <span className="pt-cmd-line"><span className="dim">$</span> {m.command}</span>
        <span className={`pt-exit ${m.code ? 'bad' : ''}`}>exit {m.code ?? '?'}</span>
        <CopyButton text={m.command} label="Copy command" />
        <button className="pt-link" onClick={() => h.onSendToTerminal(m.command)}>Send to terminal</button>
        {m.output && <CopyButton text={m.output} label="Copy output" />}
      </div>
      {m.output && <pre className="pt-cmd-out">{long && !all ? lines.slice(0, 12).join('\n') : m.output}</pre>}
      {long && <button className="pt-link pt-showall" onClick={() => setAll((a) => !a)}>{all ? 'Show less' : `Show all (${lines.length} lines)`}</button>}
    </div>
  );
}

export function ChatCard({ m, h }: { m: ChatMsg; h: CardHandlers }) {
  switch (m.role) {
    case 'user':
      return (
        <>
          <div className="pt-msg user"><div className="pt-bubble">{m.text}</div><div className="pt-msg-actions"><CopyButton text={m.text} /></div></div>
          {m.context && <details className="pt-disclose"><summary>Project context — {m.context}</summary><div className="pt-disclose-body">Name, stack, file list and the start of the README are sent with this turn.</div></details>}
        </>
      );
    case 'cmd':
      return <CmdCard m={m} h={h} />;
    case 'approval':
      return (
        <div className={`pt-cmd pt-card-approval ${m.state === 'pending' ? 'waiting' : m.state === 'denied' ? 'bad' : ''}`}>
          <div className="pt-cmd-head">
            <span className="pt-cmd-line"><span className="dim">$</span> {m.command}</span>
            {m.state === 'pending' && <span className="pt-exit">waiting for you</span>}
          </div>
          <div className="pt-card-body">
            <div className="pt-card-note">The agent wants to run this command on this computer.</div>
            <DecisionRow id={m.id} state={m.state} yes="Run" onDecide={h.onDecide} />
          </div>
        </div>
      );
    case 'diff':
      return (
        <div className={`pt-cmd pt-card-approval ${m.state === 'pending' ? 'waiting' : m.state === 'denied' ? 'bad' : ''}`}>
          <div className="pt-cmd-head">
            <span className="pt-cmd-line"><span className="dim">{m.op}</span> {m.path}</span>
            {m.state === 'pending' && <span className="pt-exit">waiting for you</span>}
          </div>
          <div className="pt-card-body">
            <pre className="pt-diff">{m.lines.map((l, i) => <span key={i} className={`d${l.t === '+' ? 'a' : l.t === '-' ? 'd' : l.t === '@' ? 'h' : 'c'}`}>{l.t === '@' ? l.s : `${l.t}${l.s}`}{'\n'}</span>)}</pre>
            {m.state === 'applied' ? (
              <div className="pt-approve">
                <button className="pt-btn solid" onClick={() => h.onDiffAction?.(m.id, 'keep')}>Keep</button>
                <button className="pt-btn" onClick={() => h.onDiffAction?.(m.id, 'revert')}>Revert file</button>
              </div>
            ) : m.state === 'reverted' || m.state === 'kept' ? (
              <div className={`pt-decided ${m.state === 'reverted' ? 'bad' : 'ok'}`}>{m.state === 'reverted' ? 'Reverted' : 'Kept'}</div>
            ) : (
              <DecisionRow id={m.id} state={m.state} yes="Apply" onDecide={h.onDecide} />
            )}
          </div>
        </div>
      );
    default:
      return (
        <div className="pt-msg ai">
          {m.thinking && <details className="pt-disclose pt-thinking"><summary>Thinking</summary><div className="pt-disclose-body">{m.thinking}</div></details>}
          {m.text.split('\n\n').map((para, i) => <p key={i}>{para}</p>)}
          {m.code && (
            <div className="pt-cb">
              <pre><code>{m.code}</code></pre>
              <div className="pt-cb-actions"><CopyButton text={m.code!} label="Copy code" /><button className="pt-link" onClick={() => h.onSendToTerminal(m.code!.replace(/^\$ /gm, ''))}>Send to terminal</button></div>
            </div>
          )}
          {m.working ? <div className="pt-working" aria-label="Working"><i /><i /><i /></div> : <div className="pt-msg-actions"><CopyButton text={m.text} /></div>}
        </div>
      );
  }
}
