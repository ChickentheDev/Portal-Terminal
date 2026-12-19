// First-run local-AI setup overlay (Sam, 2026-12-19): full-screen glass card
// with an animated loading bar while Ollama installs and Hermes 3 8B pulls.
// Nothing installs until the user clicks Install (consent); Skip remembers
// the choice and Settings → Agent & model can re-run it any time.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SETUP_STEPS, ollamaSetupCancel, ollamaSetupRun, progressText, stepIndex,
  type OllamaStatus, type SetupEvent, type SetupStep,
} from '../api/ollama';
import { GlassPanel } from '../glass';
import { LogoMark } from './Logo';
import { corner } from './corners';
import { useUi } from './uiContext';

export type SetupPhase = 'consent' | 'running' | 'error' | 'cancelled' | 'done';

export interface SetupView {
  phase: SetupPhase;
  step: SetupStep;
  label: string;
  percent: number;
  completedBytes: number | null;
  totalBytes: number | null;
  message: string | null;
  error: string | null;
}

const initialView = (status: OllamaStatus | null): SetupView => ({
  phase: 'consent',
  step: status?.binaryPresent ? 'pull' : 'install',
  label: 'Set up local AI',
  percent: 0,
  completedBytes: null,
  totalBytes: null,
  message: null,
  error: null,
});

/** Headless screenshot states: ?setup=consent|installing|pulling|error */
export function mockSetupView(kind: string): SetupView | null {
  switch (kind) {
    case 'consent':
      return initialView(null);
    case 'installing':
      return { phase: 'running', step: 'install', label: 'Installing Ollama', percent: 11,
        completedBytes: 92 * 1024 * 1024, totalBytes: 168 * 1024 * 1024,
        message: 'Downloading from ollama.com', error: null };
    case 'pulling':
      return { phase: 'running', step: 'pull', label: 'Downloading Hermes 3 8B (hermes3:8b)', percent: 61,
        completedBytes: Math.round(2.15 * 1024 ** 3), totalBytes: Math.round(4.7 * 1024 ** 3),
        message: 'pulling 667b0c1932bc', error: null };
    case 'error':
      return { phase: 'error', step: 'pull', label: 'Downloading Hermes 3 8B (hermes3:8b)', percent: 38,
        completedBytes: null, totalBytes: null, message: null,
        error: 'model pull failed: no space left on device' };
    default:
      return null;
  }
}

export function OllamaSetup({ status, mock, reinstall, repull, onClose, onDone }: {
  status: OllamaStatus | null;
  /** Screenshot/mock view; disables real runs. */
  mock?: SetupView | null;
  reinstall?: boolean;
  repull?: boolean;
  onClose: (skipped: boolean) => void;
  onDone: () => void;
}) {
  const ui = useUi();
  const [view, setView] = useState<SetupView>(() => mock ?? initialView(status));
  const running = useRef(false);
  const doneTimer = useRef<number | null>(null);

  const apply = useCallback((e: SetupEvent) => {
    if (e.type === 'step') {
      setView((v) => ({
        ...v, phase: 'running', step: e.step, label: e.label,
        // Bar never runs backwards (per-layer pull totals jump around).
        percent: Math.max(v.percent, Math.min(100, e.percent)),
        completedBytes: e.completedBytes, totalBytes: e.totalBytes, message: e.message,
      }));
    } else if (e.type === 'done') {
      running.current = false;
      setView((v) => ({ ...v, phase: 'done', step: 'ready', label: 'Ready', percent: 100 }));
      doneTimer.current = window.setTimeout(onDone, 900);
    } else if (e.type === 'cancelled') {
      running.current = false;
      setView((v) => ({ ...v, phase: 'cancelled', message: 'Setup cancelled. Nothing was removed; run it again any time from Settings.' }));
    } else {
      running.current = false;
      setView((v) => ({ ...v, phase: 'error', error: e.message }));
    }
  }, [onDone]);

  const start = useCallback(() => {
    if (running.current || mock) return;
    running.current = true;
    setView({ ...initialView(status), phase: 'running', label: 'Installing Ollama' });
    ollamaSetupRun({ reinstall, repull }, apply).catch((err) => {
      // The error event normally carries this; ignore the duplicate rejection
      // unless no event arrived (e.g. command missing).
      setView((v) => (v.phase === 'running'
        ? { ...v, phase: 'error', error: err instanceof Error ? err.message : String(err) }
        : v));
      running.current = false;
    });
  }, [apply, mock, reinstall, repull, status]);

  useEffect(() => () => {
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
  }, []);

  const cancel = () => { void ollamaSetupCancel(); };
  const current = stepIndex(view.step);
  const bytes = progressText(view.completedBytes, view.totalBytes);
  const needsInstall = reinstall || !status?.binaryPresent;
  const needsPull = repull || !status?.modelPresent;

  return (
    <>
      <div className="pt-scrim pt-scrim-setup" aria-hidden="true" />
      <GlassPanel layer={1} className="pt-setup" radius={corner('3xl')} tint={ui.modalTint}
        strength={1.0} bezel={16} chroma={0.3} frost={4} shadow={0.6}
        role="dialog" aria-modal="true" aria-labelledby="pt-setup-title">
        <div className="pt-setup-head">
          <LogoMark size={44} />
          <div>
            <h2 id="pt-setup-title">Set up local AI</h2>
            <p>Portal Terminal runs its agent on your machine with Ollama + Hermes 3 8B. No account, nothing leaves this computer.</p>
          </div>
        </div>

        <ol className="pt-setup-steps">
          {SETUP_STEPS.map((s, i) => {
            const state = view.phase === 'done' || i < current ? 'done'
              : i === current && view.phase !== 'consent' ? 'active' : 'todo';
            return (
              <li key={s.id} className={state}>
                <span className="pt-setup-dot" aria-hidden="true">{state === 'done' ? '✓' : ''}</span>
                <span>{s.id === 'pull' ? `${s.label} (~4.7 GB)` : s.label}</span>
              </li>
            );
          })}
        </ol>

        {view.phase === 'consent' && (
          <>
            <p className="pt-setup-note">
              {needsInstall
                ? 'This downloads Ollama from ollama.com and installs it for your user account, then downloads the Hermes 3 8B model (about 4.7 GB).'
                : needsPull
                  ? 'Ollama is installed. This downloads the Hermes 3 8B model (about 4.7 GB) into it.'
                  : 'Ollama and Hermes 3 8B are already here. This just starts Ollama and checks the model.'}
            </p>
            <div className="pt-setup-actions">
              <button className="pt-btn" onClick={() => onClose(true)}>Skip for now</button>
              <button className="pt-btn solid" onClick={start} autoFocus>
                {needsInstall ? 'Install Ollama + Hermes' : needsPull ? 'Download Hermes' : 'Start Ollama'}
              </button>
            </div>
          </>
        )}

        {(view.phase === 'running' || view.phase === 'done') && (
          <>
            <div className="pt-setup-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round(view.percent)} aria-label={view.label}>
              <i style={{ width: `${view.percent}%` }} className={view.phase === 'done' ? 'done' : ''} />
            </div>
            <div className="pt-setup-meta">
              <span>{view.label}{view.message ? ` — ${view.message}` : ''}</span>
              <span className="pt-setup-pct">{Math.round(view.percent)}%{bytes ? ` · ${bytes}` : ''}</span>
            </div>
            {view.phase === 'running' && (
              <div className="pt-setup-actions">
                <button className="pt-btn" onClick={cancel}>Cancel</button>
              </div>
            )}
          </>
        )}

        {(view.phase === 'error' || view.phase === 'cancelled') && (
          <>
            <p className="pt-setup-note pt-setup-error" role="alert">
              {view.phase === 'error' ? view.error : view.message}
            </p>
            <div className="pt-setup-actions">
              <button className="pt-btn" onClick={() => onClose(true)}>Skip for now</button>
              <button className="pt-btn solid" onClick={start} autoFocus>Retry</button>
            </div>
          </>
        )}
      </GlassPanel>
    </>
  );
}
