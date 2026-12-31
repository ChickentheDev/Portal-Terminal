// Settings modal on overlay glass (v0.3.9 fields, Brad). Edits a local copy; Save
// hands it to PortalShell, which applies it live (theme, fonts, glass options).
// Persisting needs a settings_set command (not in dev1 yet; see proposals file).
import { useEffect, useRef, useState } from 'react';
import { checkForUpdate, openReleaseUrl, parseReleaseNotes, providerKeysStatus, providerKeyRemove, providerKeySet, providerKeyTest, PROVIDERS, hfCancel, hfDownload, hfFiles, hfSearch, formatBytes, ollamaModelPull, ollamaSetupCancel, progressText, validateModelName, hotfixStatus, type AvailableUpdate, type HfFile, type HfModel, type KeyStatus, type OllamaStatus, type ProviderId, type Settings, type Snippet } from '../api';
import { GlassPanel, useSpring } from '../glass';
import { BRAND_ACCENT, THEMES } from './themes';
import { LogoMark } from './Logo';
import { FocusRing } from './FocusRing';
import { useUi } from './uiContext';
import { corner } from './corners';
import { McpPanel, SkillsPanel } from './ExtensionsPanel';

/**
 * Appearance prefs. `glass` and `layout` are real Settings keys (Greg's settings_get /
 * settings_set). `reduceMotion` and `animatedBackdrop` ride in Settings' extra keys
 * (Rust preserves unknown keys) until Greg adds them to the typed struct.
 */
export interface GlassPrefs { glass: 'auto' | 'on' | 'off'; reduceMotion: boolean; animatedBackdrop: boolean }
export function glassPrefs(s: Settings): GlassPrefs {
  const g = (s as { glass?: unknown }).glass;
  return {
    glass: g === 'on' || g === 'off' ? g : 'auto',
    reduceMotion: s.reduceMotion === true,
    animatedBackdrop: s.animatedBackdrop === true, // default off: an idle terminal idles the GPU (Timmy G-05, Sam)
  };
}

/** Every text-like field in the form sits in a G2 FocusRing (same token as the field's --pt-r = radius-sm); `grow` lets it share a row with a button. */
const Ring = ({ children, grow }: { children: React.ReactNode; grow?: boolean }) => <FocusRing r="sm" className={grow ? 'pt-grow' : undefined}>{children}</FocusRing>;

const V039_THEME_LABEL: Record<Settings['theme'], string> = { dark: 'Black', light: 'White', 'warp-dark': 'Warp Dark', dracula: 'Dracula', nord: 'Nord', 'solarized-dark': 'Solarized Dark', 'one-dark': 'One Dark' };

export function SettingsModal({ open, settings, onClose, onSave, flash, version, glassActive, ollama, onRunSetup, onRefreshOllama, onModelChange }: {
  open: boolean; settings: Settings; onClose: () => void; onSave: (s: Settings) => void; flash: (t: string) => void;
  version?: string; glassActive?: 'webgl2' | 'fallback';
  ollama?: OllamaStatus | null;
  onRunSetup?: (reinstall: boolean, repull: boolean) => void;
  onRefreshOllama?: () => void;
  /** Persist a new agent model immediately (after a successful pull). */
  onModelChange?: (model: string) => void;
}) {
  const ui = useUi();
  const [d, setD] = useState<Settings>(settings);
  const [upd, setUpd] = useState<{ msg: string; update?: AvailableUpdate; busy?: boolean }>({ msg: '' });
  const checkUpd = async () => {
    setUpd({ msg: 'Checking…', busy: true });
    const r = await checkForUpdate();
    if (r.status === 'available') setUpd({ msg: `Version ${r.update.version} is available (you have ${r.update.currentVersion}).`, update: r.update });
    else if (r.status === 'current') setUpd({ msg: 'You are on the latest version.' });
    else setUpd({ msg: r.reason });
  };
  const installUpd = async () => {
    if (!upd.update) return;
    setUpd((u) => ({ ...u, busy: true, msg: 'Downloading update…' }));
    try { await upd.update.install((pct) => setUpd((u) => ({ ...u, msg: pct == null ? 'Downloading update…' : `Downloading update… ${pct}%` }))); }
    catch (e) { setUpd({ msg: `Update failed: ${e instanceof Error ? e.message : String(e)}` }); }
  };
  const [keys, setKeys] = useState<KeyStatus[]>([]);
  const [keyDraft, setKeyDraft] = useState<Partial<Record<ProviderId, string>>>({});
  const [keyMsg, setKeyMsg] = useState<Partial<Record<ProviderId, string>>>({});
  const [hotfixId, setHotfixId] = useState(0);
  useEffect(() => { if (open) hotfixStatus().then((s) => setHotfixId(s.appliedId)).catch(() => {}); }, [open]);
  useEffect(() => { if (open) providerKeysStatus().then(setKeys).catch(() => setKeys([])); }, [open]);
  const saveKey = async (id: ProviderId) => {
    const key = (keyDraft[id] ?? '').trim();
    if (!key) return;
    try {
      const st = await providerKeySet(id, key);
      setKeys((ks) => ks.map((k) => (k.provider === id ? st : k)));
      setKeyDraft((d) => ({ ...d, [id]: '' }));
      setKeyMsg((m) => ({ ...m, [id]: 'Saved. Test it, then pick a model in the composer.' }));
    } catch (e) { setKeyMsg((m) => ({ ...m, [id]: String(e) })); }
  };
  const testKey = async (id: ProviderId) => {
    setKeyMsg((m) => ({ ...m, [id]: 'Testing…' }));
    const r = await providerKeyTest(id).catch((e) => ({ ok: false, message: String(e) }));
    setKeyMsg((m) => ({ ...m, [id]: r.message }));
  };
  const removeKey = async (id: ProviderId) => {
    const st = await providerKeyRemove(id).catch(() => null);
    if (st) setKeys((ks) => ks.map((k) => (k.provider === id ? st : k)));
    setKeyMsg((m) => ({ ...m, [id]: 'Key removed.' }));
  };
  const [advanced, setAdvanced] = useState(false);
  const [hfQuery, setHfQuery] = useState('');
  const [hfResults, setHfResults] = useState<HfModel[]>([]);
  const [hfRepo, setHfRepo] = useState('');
  const [hfFileList, setHfFileList] = useState<HfFile[]>([]);
  const [hfMsg, setHfMsg] = useState('');
  const [hfProgress, setHfProgress] = useState<{ label: string; percent: number } | null>(null);
  const searchHf = async () => {
    setHfMsg('Searching Hugging Face…'); setHfFileList([]); setHfRepo('');
    try { const r = await hfSearch(hfQuery); setHfResults(r); setHfMsg(r.length ? '' : 'No GGUF models found.'); }
    catch (e) { setHfMsg(String(e)); }
  };
  const openHfRepo = async (repo: string) => {
    setHfRepo(repo); setHfMsg('Loading files…');
    try { const f = await hfFiles(repo); setHfFileList(f); setHfMsg(f.length ? '' : 'No single-file GGUF quants in this repo.'); }
    catch (e) { setHfMsg(String(e)); }
  };
  const downloadHf = (file: string) => {
    setHfProgress({ label: `Downloading ${file}`, percent: 0 }); setHfMsg('');
    hfDownload(hfRepo, file).onmessage = (e) => {
      if (e.type === 'progress') setHfProgress({ label: e.label, percent: e.percent });
      else if (e.type === 'done') { setHfProgress(null); setHfMsg(`Imported into Ollama as ${e.model} — pick it in the composer model selector.`); onRefreshOllama?.(); }
      else if (e.type === 'cancelled') { setHfProgress(null); setHfMsg('Download cancelled.'); }
      else { setHfProgress(null); setHfMsg(e.message); }
    };
  };
  const [pull, setPull] = useState<{ model: string; percent: number; label: string; bytes: string | null } | null>(null);
  const [pullMsg, setPullMsg] = useState('');
  const pullTypedModel = () => {
    const v = validateModelName(d.model);
    if ('error' in v) { setPullMsg(v.error); return; }
    const model = v.model;
    set('model', model);
    setPullMsg('');
    setPull({ model, percent: 0, label: `Downloading ${model}`, bytes: null });
    ollamaModelPull(model, (e) => {
      if (e.type === 'step') {
        setPull({ model, percent: e.percent, label: e.label, bytes: progressText(e.completedBytes, e.totalBytes) });
      } else if (e.type === 'done') {
        setPull(null);
        setPullMsg(`${model} downloaded and set as the agent model.`);
        onModelChange?.(model);
        onRefreshOllama?.();
      } else if (e.type === 'cancelled') {
        setPull(null); setPullMsg('Pull cancelled.');
      } else {
        setPull(null); setPullMsg(e.message);
      }
    }).catch((e) => { setPull(null); setPullMsg(e instanceof Error ? e.message : String(e)); });
  };
  const [t] = useSpring(open ? 1 : 0, { stiffness: 380, damping: 28 });
  const first = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) { setD(settings); setPullMsg(''); setTimeout(() => first.current?.focus(), 0); }
    wasOpen.current = open;
  }, [open, settings]);
  if (!open && t < 0.01) return null;
  const tt = Math.max(0, Math.min(1, t));
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setD((x) => ({ ...x, [k]: v }));
  const num = (k: 'ctx' | 'maxSteps' | 'timeout' | 'termFont' | 'chatFont') => ({
    type: 'number', value: d[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) || 0),
  });
  const gp = glassPrefs(d);
  const snippets: Snippet[] = d.snippets ?? [];
  const ollamaLine = !ollama ? 'Checking Ollama…'
    : !ollama.localHost ? `Ollama address points at another machine (${d.host}).`
    : ollama.running && ollama.modelPresent ? `Ollama${ollama.version ? ` ${ollama.version}` : ''} is running and ${ollama.model} is installed.`
    : ollama.running ? `Ollama is running, but ${ollama.model} is not downloaded yet.`
    : ollama.binaryPresent ? 'Ollama is installed but not running.'
    : 'Ollama is not installed on this machine yet.';
  return (
    <>
      {open && <div className="pt-scrim pt-scrim-modal" onMouseDown={onClose} aria-hidden="true" />}
      <GlassPanel layer={1} className="pt-modal" radius={corner('3xl')} tint={ui.modalTint} strength={1.0} bezel={16} chroma={0.3} frost={4} shadow={0.6} opacity={tt}
        style={{ transform: `translate(-50%, -50%) scale(${0.96 + 0.04 * t})`, opacity: Math.min(1, tt * 1.3), pointerEvents: open ? 'auto' : 'none' }}
        role="dialog" aria-modal="true" aria-labelledby="pt-settings-title"
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
        <h2 id="pt-settings-title">Settings</h2>
        <div className="pt-form">
          <div className="pt-section">Agent &amp; model</div>
          <label>Agent model
            <span className="pt-pick"><Ring grow><input ref={first} value={d.model} spellCheck={false} placeholder="e.g. qwen3:8b"
              onChange={(e) => set('model', e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!pull) pullTypedModel(); } }} /></Ring>
              <button type="button" className="pt-btn small" disabled={!!pull} onClick={pullTypedModel}>{pull ? 'Pulling…' : 'Pull model'}</button></span>
            <span className="pt-field-hint">Type any Ollama model (qwen3:8b, llama3.1:8b, gemma3:4b…) and Pull downloads exactly that into Ollama, then sets it as the agent model. Hermes 3 8B is the default.</span>
            {pull && (
              <div>
                <div className="pt-field-hint">{pull.label} — {Math.round(pull.percent)}%{pull.bytes ? ` · ${pull.bytes}` : ''}</div>
                <div className="pt-progress"><div className="pt-progress-bar" style={{ width: `${pull.percent}%` }} /></div>
                <button type="button" className="pt-btn small" onClick={() => void ollamaSetupCancel()}>Cancel pull</button>
              </div>
            )}
            {pullMsg && <span className="pt-field-hint">{pullMsg}</span>}
          </label>
          <div className="pt-models"><div className="pt-models-head"><span>Local AI setup</span>
            <span className="pt-pick">
              <button type="button" className="pt-btn small" onClick={() => onRunSetup?.(true, false)}>Reinstall Ollama</button>
              <button type="button" className="pt-btn small" onClick={() => onRunSetup?.(false, true)}>Re-pull model</button>
              <button type="button" className="pt-btn small" onClick={onRefreshOllama}>Refresh</button>
            </span></div>
            <div className="pt-field-hint">{ollamaLine}{ollama && ollama.models.length > 0 ? ` Installed: ${ollama.models.join(', ')}.` : ''}</div></div>
          <div className="pt-models"><div className="pt-models-head"><span>Cloud API keys</span></div>
            {PROVIDERS.map((p) => {
              const st = keys.find((k) => k.provider === p.id);
              return (
                <label key={p.id}>{p.label}{st?.present ? ` — saved (${st.hint})` : ''}
                  <span className="pt-pick"><Ring grow><input type="password" autoComplete="off" spellCheck={false}
                    placeholder={st?.present ? 'Paste a new key to replace' : p.keyHint}
                    value={keyDraft[p.id] ?? ''} onChange={(e) => setKeyDraft((d) => ({ ...d, [p.id]: e.target.value }))} /></Ring>
                    <button type="button" className="pt-btn small" onClick={() => void saveKey(p.id)}>Save key</button>
                    <button type="button" className="pt-btn small" disabled={!st?.present} onClick={() => void testKey(p.id)}>Test</button>
                    <button type="button" className="pt-btn small" disabled={!st?.present} onClick={() => void removeKey(p.id)}>Remove</button></span>
                  {keyMsg[p.id] && <span className="pt-field-hint">{keyMsg[p.id]}</span>}
                </label>
              );
            })}
            <span className="pt-field-hint">Keys stay on this machine (app data file, owner-only permissions) and are never shown again. With a key saved, that provider's models appear in the composer model selector. Agent model above also accepts provider:model, e.g. anthropic:claude-sonnet-4-5.</span>
          </div>
          <div className="pt-models"><div className="pt-models-head"><span>Hugging Face models</span></div>
            <label>Search GGUF models
              <span className="pt-pick"><Ring grow><input value={hfQuery} spellCheck={false} placeholder="e.g. qwen2.5 7b instruct"
                onChange={(e) => setHfQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchHf(); } }} /></Ring>
                <button type="button" className="pt-btn small" onClick={() => void searchHf()}>Search</button></span>
            </label>
            {hfResults.map((m) => (
              <button key={m.id} type="button" className="pt-menu-item" onClick={() => void openHfRepo(m.id)}>
                <span className="pt-menu-label">{m.id}{hfRepo === m.id ? ' ✓' : ''}</span>
                <span className="pt-menu-desc">{m.downloads.toLocaleString()} downloads · {m.likes} likes</span>
              </button>
            ))}
            {hfFileList.map((f) => (
              <div key={f.name} className="pt-models-head"><span>{f.name}{f.size ? ` · ${formatBytes(f.size)}` : ''}</span>
                <button type="button" className="pt-btn small" disabled={!!hfProgress} onClick={() => downloadHf(f.name)}>Download</button></div>
            ))}
            {hfProgress && (
              <div>
                <div className="pt-field-hint">{hfProgress.label} — {Math.round(hfProgress.percent)}%</div>
                <div className="pt-progress"><div className="pt-progress-bar" style={{ width: `${hfProgress.percent}%` }} /></div>
                <button type="button" className="pt-btn small" onClick={() => void hfCancel()}>Cancel download</button>
              </div>
            )}
            {hfMsg && <span className="pt-field-hint">{hfMsg}</span>}
            <label>Hugging Face token (optional){keys.find((k) => k.provider === 'huggingface')?.present ? ` — saved (${keys.find((k) => k.provider === 'huggingface')?.hint})` : ''}
              <span className="pt-pick"><Ring grow><input type="password" autoComplete="off" spellCheck={false} placeholder="hf_… (gated repos only)"
                value={keyDraft.huggingface ?? ''} onChange={(e) => setKeyDraft((d) => ({ ...d, huggingface: e.target.value }))} /></Ring>
                <button type="button" className="pt-btn small" onClick={() => void saveKey('huggingface')}>Save token</button>
                <button type="button" className="pt-btn small" disabled={!keys.find((k) => k.provider === 'huggingface')?.present} onClick={() => void removeKey('huggingface')}>Remove</button></span>
            </label>
            <span className="pt-field-hint">Downloads the .gguf, then imports it into Ollama so it appears in the model selector. Q4_K_M is the usual sweet spot.</span>
          </div>
          <McpPanel flash={flash} />
          <SkillsPanel flash={flash} />
          <div className="pt-section">Appearance</div>
          <div className="pt-row3">
            <label>Theme<Ring><select value={d.theme} onChange={(e) => set('theme', e.target.value as Settings['theme'])}>
              {(Object.keys(THEMES) as Settings['theme'][]).map((k) => <option key={k} value={k}>{V039_THEME_LABEL[k]}</option>)}</select></Ring></label>
            <label>Accent color<span className="pt-pick"><input type="color" value={d.accent || THEMES[d.theme]?.accent || BRAND_ACCENT} onChange={(e) => set('accent', e.target.value)} />
              <button type="button" className="pt-btn small" onClick={() => set('accent', '')}>Theme accent</button></span></label>
            <label>Chat layout<Ring><select value={d.layout === 'side' ? 'side' : 'stacked'} onChange={(e) => setD((x) => ({ ...x, layout: e.target.value as Settings['layout'] }))}>
              <option value="stacked">Stacked (chat above terminal)</option><option value="side">Side by side</option></select></Ring></label>
          </div>
          <div className="pt-row3">
            <label>Chat font<Ring><select value={d.chatFontFamily} onChange={(e) => set('chatFontFamily', e.target.value as Settings['chatFontFamily'])}>
              <option value="system">System Sans</option><option value="jetbrains">JetBrains Mono</option><option value="fira">Fira Code</option><option value="plex">IBM Plex Mono</option></select></Ring></label>
            <label>Chat font size<Ring><input {...num('chatFont')} min={12} max={20} /></Ring></label>
            <label>Glass effects<Ring><select value={gp.glass} onChange={(e) => setD((x) => ({ ...x, glass: e.target.value as GlassPrefs['glass'] }))}>
              <option value="auto">Auto</option><option value="on">On</option><option value="off">Off</option></select></Ring>
              <span className="pt-field-hint">Auto uses Liquid Glass only on a hardware GPU; Off = flat translucent panels.{glassActive ? ` Now: ${glassActive === 'webgl2' ? 'glass' : 'flat'}.` : ''}</span></label>
          </div>
          <div className="pt-checks">
            <label className="pt-check"><input type="checkbox" checked={gp.reduceMotion} onChange={(e) => setD((x) => ({ ...x, reduceMotion: e.target.checked }))} />Reduce motion<span className="pt-field-hint">Also on when the system asks for it.</span></label>
            <label className="pt-check"><input type="checkbox" checked={gp.animatedBackdrop} onChange={(e) => setD((x) => ({ ...x, animatedBackdrop: e.target.checked }))} />Animated backdrop<span className="pt-field-hint">The aurora glow drifts slowly. Keeps the GPU busy.</span></label>
          </div>

          <div className="pt-row3">
            <label>Terminal font<Ring><select value={d.termFontFamily} onChange={(e) => set('termFontFamily', e.target.value as Settings['termFontFamily'])}>
              <option value="system">System Mono</option><option value="jetbrains">JetBrains Mono</option><option value="fira">Fira Code</option><option value="plex">IBM Plex Mono</option></select></Ring></label>
            <label>Terminal font size<Ring><input {...num('termFont')} min={9} max={28} /></Ring></label>
          </div>
          <label>Start new chats in<span className="pt-pick"><Ring grow><input value={d.startDir} spellCheck={false} onChange={(e) => set('startDir', e.target.value)} /></Ring>
            <button type="button" className="pt-btn small" onClick={() => flash('Folder picker arrives with the dialog plugin')}>Browse</button></span></label>
          <div className="pt-section">Slash commands</div>
          <div className="pt-models">
            <div className="pt-models-head"><span>Your /commands</span><button type="button" className="pt-btn small" onClick={() => set('snippets', [...snippets, { name: '', prompt: '' }])}>Add command</button></div>
            {snippets.map((s, i) => (
              <div key={i} className="pt-snippet">
                <Ring><input placeholder="name" value={s.name} spellCheck={false} onChange={(e) => set('snippets', snippets.map((x, j) => (j === i ? { ...x, name: e.target.value.replace(/[^\w-]/g, '') } : x)))} /></Ring>
                <Ring><input placeholder="prompt — {diff} attaches the uncommitted diff" value={s.prompt} onChange={(e) => set('snippets', snippets.map((x, j) => (j === i ? { ...x, prompt: e.target.value } : x)))} /></Ring>
                <button type="button" className="pt-icon" aria-label="Remove command" onClick={() => set('snippets', snippets.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <span className="pt-field-hint">Your own /commands: a name and a prompt. Saved with the rest of Settings.</span>
          </div>

          <button type="button" className="pt-section pt-advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
            Advanced {advanced ? '▾' : '▸'}
          </button>
          {advanced && (<>
          <label>Ollama address
            <Ring><input value={d.host} spellCheck={false} onChange={(e) => set('host', e.target.value)} /></Ring>
            <span className="pt-field-hint">Another machine? Enter its address, e.g. 192.168.1.10 — the port defaults to 11434.</span>
          </label>
          <label className="pt-check"><input type="checkbox" checked={d.fallbackEnabled} onChange={(e) => set('fallbackEnabled', e.target.checked)} />Fall back to another model if the agent model fails</label>
          <label>Start Ollama automatically<Ring><select value={d.autoOllama ? 'yes' : 'no'} onChange={(e) => set('autoOllama', e.target.value === 'yes')}><option value="yes">Yes</option><option value="no">No</option></select></Ring></label>
          <div className="pt-row3">
            <label>Context size<Ring><input {...num('ctx')} min={1024} step={1024} /></Ring></label>
            <label>Commands per message<Ring><input {...num('maxSteps')} min={1} max={100} /></Ring></label>
            <label>Command timeout (s)<Ring><input {...num('timeout')} min={5} max={3600} /></Ring></label>
          </div>
          <label className="pt-check"><input type="checkbox" checked={d.projectContext} onChange={(e) => set('projectContext', e.target.checked)} />Project context<span className="pt-field-hint">Tell the agent about the project at the start of every turn.</span></label>
          <label>Your instructions for the AI<Ring><textarea rows={5} value={d.instructions} spellCheck={false} onChange={(e) => set('instructions', e.target.value)} /></Ring></label>

            <label>Shell (blank for default)<Ring><input value={d.shell} placeholder="/bin/bash" spellCheck={false} onChange={(e) => set('shell', e.target.value)} /></Ring></label>
          <label className="pt-check"><input type="checkbox" checked={d.shellIntegration} onChange={(e) => set('shellIntegration', e.target.checked)} />Shell integration<span className="pt-field-hint">Real exit codes and durations in command blocks (bash, zsh, fish). Applies to new terminal tabs.</span></label>
          <label className="pt-check"><input type="checkbox" checked={d.nanoComplete} onChange={(e) => set('nanoComplete', e.target.checked)} />Nano autocomplete<span className="pt-field-hint">VS Code-style suggestions while editing inside nano. Tab or Enter accepts.</span></label>

          </>)}
          <div className="pt-section">Updates &amp; about</div>
          <div className="pt-models">
            <div className="pt-models-head"><span>Portal Terminal {version ?? '0.4.0-dev'}</span>
              <span className="pt-pick">
                {upd.update && <button type="button" className="pt-btn small" disabled={upd.busy} onClick={() => { void openReleaseUrl(upd.update!.releaseUrl).catch(() => {}); }}>View release</button>}
                {upd.update && <button type="button" className="pt-btn small solid" disabled={upd.busy} onClick={installUpd}>{upd.update.source === 'signed' ? 'Install & restart' : 'Download'}</button>}
                <button type="button" className="pt-btn small" disabled={upd.busy} onClick={checkUpd}>Check for updates</button>
              </span></div>
            <div className="pt-field-hint">{upd.msg || 'Updates come from GitHub Releases. The app checks once on launch and shows what is new.'}</div>
            <div className="pt-field-hint">Hotfixes: small UI fixes auto-download from GitHub and apply on restart — no new version needed{hotfixId ? ` (hotfix #${hotfixId} applied)` : ''}. Native/Rust fixes still ship in a release.</div>
            {upd.update && parseReleaseNotes(upd.update.notes).map((sec) => (
              <div className="pt-update-notes" key={sec.title}>
                <h4>{sec.title}</h4>
                <ul>{sec.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
              </div>
            ))}
          </div>
          <div className="pt-about"><LogoMark size={40} /><div><b>Portal Terminal</b><span>Version {version ?? '0.4.0-dev'} · Liquid Glass UI</span></div></div>
        </div>
        <div className="pt-modal-actions">
          <button className="pt-btn" onClick={onClose}>Cancel</button>
          <button className="pt-btn solid" onClick={() => { onSave(d); onClose(); }}>Save</button>
        </div>
      </GlassPanel>
    </>
  );
}
