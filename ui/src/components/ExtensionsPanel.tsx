// MCP servers + skills: installed list, one-click library, custom add.
// Rendered inside Settings. Secret values are write-only (masked inputs,
// Rust never returns them).
import { useEffect, useMemo, useState } from 'react';
import {
  mcpCatalog, mcpInstall, mcpList, mcpRemove, mcpSave, mcpTest, mcpToggle,
  skillsCatalog, skillsInstall, skillsList, skillsRemove, skillsSave, skillsToggle,
  type McpCatalogEntry, type McpServerView, type Skill, type SkillCatalogEntry,
} from '../api';

export function McpPanel({ flash }: { flash: (t: string) => void }) {
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [catalog, setCatalog] = useState<McpCatalogEntry[]>([]);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState('');
  const [installing, setInstalling] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState({ name: '', transport: 'stdio' as 'stdio' | 'http', command: '', args: '', url: '', env: '' });
  const [showCustom, setShowCustom] = useState(false);

  useEffect(() => {
    mcpList().then(setServers).catch((e) => setMsg(String(e)));
    mcpCatalog().then(setCatalog).catch(() => {});
  }, []);

  const installedIds = useMemo(() => new Set(servers.map((s) => s.source || s.id)), [servers]);
  const shown = catalog.filter((e) =>
    `${e.name} ${e.description} ${e.category}`.toLowerCase().includes(query.toLowerCase()));

  const install = async (entry: McpCatalogEntry) => {
    const prompts = [...entry.prompts, ...(entry.argPrompt ? [entry.argPrompt] : [])];
    if (prompts.length && installing !== entry.id) { setInstalling(entry.id); setValues({}); return; }
    setMsg(`Installing ${entry.name}…`);
    try {
      const next = await mcpInstall(entry.id, values);
      setServers(next); setInstalling(null); setValues({});
      setMsg(`${entry.name} installed and enabled. Hit Test to connect and list its tools.`);
      flash(`${entry.name} MCP installed`);
    } catch (e) { setMsg(String(e)); }
  };

  const test = async (s: McpServerView) => {
    setMsg(`Connecting to ${s.name}… (first run may download the package)`);
    const r = await mcpTest(s.id).catch((e) => ({ ok: false, message: String(e), tools: [] as string[] }));
    setMsg(r.ok ? `${s.name}: ${r.message} Tools: ${r.tools.slice(0, 12).join(', ')}${r.tools.length > 12 ? '…' : ''}` : r.message);
  };

  const addCustom = async () => {
    const env: Record<string, string> = {};
    for (const line of custom.env.split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    try {
      const next = await mcpSave({
        id: '', name: custom.name, transport: custom.transport,
        command: custom.command, args: custom.args.split(/\s+/).filter(Boolean),
        env, url: custom.url, headers: {}, enabled: true, source: '',
      });
      setServers(next); setShowCustom(false);
      setCustom({ name: '', transport: 'stdio', command: '', args: '', url: '', env: '' });
      setMsg('Server saved. Hit Test to connect.');
    } catch (e) { setMsg(String(e)); }
  };

  return (
    <div className="pt-models">
      <div className="pt-models-head"><span>MCP servers</span>
        <button type="button" className="pt-btn small" onClick={() => setShowCustom(!showCustom)}>Add custom</button></div>
      <span className="pt-field-hint">Tools from enabled servers join the agent. Ask mode approves every call, Approve-for-me asks for MCP calls, Full-Access never asks. Keys stay on this machine, masked.</span>
      {servers.map((s) => (
        <div key={s.id} className="pt-models-head">
          <span>{s.name} <span className="pt-field-hint">{s.transport === 'stdio' ? `${s.command} ${s.args.join(' ')}` : s.url}
            {s.envKeys.length ? ` · env: ${s.envKeys.join(', ')}` : ''}{s.headerKeys.length ? ` · headers: ${s.headerKeys.join(', ')}` : ''}</span></span>
          <span className="pt-pick">
            <button type="button" className="pt-btn small" onClick={() => void test(s)}>Test</button>
            <button type="button" className="pt-btn small" onClick={() => void mcpToggle(s.id, !s.enabled).then(setServers).catch((e) => setMsg(String(e)))}>{s.enabled ? 'Disable' : 'Enable'}</button>
            <button type="button" className="pt-btn small" onClick={() => void mcpRemove(s.id).then(setServers).catch((e) => setMsg(String(e)))}>Remove</button>
          </span>
        </div>
      ))}
      {showCustom && (
        <div>
          <label>Name<input value={custom.name} spellCheck={false} placeholder="my-server"
            onChange={(e) => setCustom({ ...custom, name: e.target.value })} /></label>
          <label>Transport<select value={custom.transport}
            onChange={(e) => setCustom({ ...custom, transport: e.target.value as 'stdio' | 'http' })}>
            <option value="stdio">Local command (stdio)</option><option value="http">Remote URL (HTTP)</option></select></label>
          {custom.transport === 'stdio' ? (<>
            <label>Command<input value={custom.command} spellCheck={false} placeholder="npx"
              onChange={(e) => setCustom({ ...custom, command: e.target.value })} /></label>
            <label>Arguments<input value={custom.args} spellCheck={false} placeholder="-y @scope/server /path"
              onChange={(e) => setCustom({ ...custom, args: e.target.value })} /></label>
            <label>Environment (KEY=value per line)<textarea rows={2} value={custom.env} spellCheck={false}
              onChange={(e) => setCustom({ ...custom, env: e.target.value })} /></label>
          </>) : (
            <label>URL<input value={custom.url} spellCheck={false} placeholder="https://…/mcp"
              onChange={(e) => setCustom({ ...custom, url: e.target.value })} /></label>
          )}
          <button type="button" className="pt-btn small solid" onClick={() => void addCustom()}>Save server</button>
        </div>
      )}
      <div className="pt-models-head"><span>MCP library</span></div>
      <label>Search popular MCP servers<input value={query} spellCheck={false} placeholder="github, browser, search…"
        onChange={(e) => setQuery(e.target.value)} /></label>
      {shown.map((e) => (
        <div key={e.id}>
          <div className="pt-models-head">
            <span>{e.name} <span className="pt-field-hint">{e.category} · {e.description}</span></span>
            <button type="button" className="pt-btn small" disabled={installedIds.has(e.id)}
              onClick={() => void install(e)}>{installedIds.has(e.id) ? 'Installed' : installing === e.id ? 'Install now' : 'Install'}</button>
          </div>
          <div className="pt-field-hint">{e.transport === 'stdio' ? `${e.command} ${e.args.join(' ')}` : e.url} · {e.repo}{e.note ? ` · ${e.note}` : ''}</div>
          {installing === e.id && [...e.prompts, ...(e.argPrompt ? [e.argPrompt] : [])].map((prompt) => (
            <label key={prompt.key}>{prompt.label}{prompt.required ? ' (required)' : ''}
              <input type={prompt.key === 'folder' ? 'text' : 'password'} autoComplete="off" spellCheck={false}
                value={values[prompt.key] ?? ''}
                onChange={(ev) => setValues({ ...values, [prompt.key]: ev.target.value })} /></label>
          ))}
        </div>
      ))}
      {msg && <span className="pt-field-hint">{msg}</span>}
    </div>
  );
}

export function SkillsPanel({ flash }: { flash: (t: string) => void }) {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [catalog, setCatalog] = useState<SkillCatalogEntry[]>([]);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState('');
  const [custom, setCustom] = useState({ name: '', description: '', instructions: '' });
  const [showCustom, setShowCustom] = useState(false);

  useEffect(() => {
    skillsList().then(setSkills).catch((e) => setMsg(String(e)));
    skillsCatalog().then(setCatalog).catch(() => {});
  }, []);

  const installedIds = useMemo(() => new Set(skills.map((s) => s.id)), [skills]);
  const shown = catalog.filter((e) =>
    `${e.name} ${e.description} ${e.category}`.toLowerCase().includes(query.toLowerCase()));

  const install = async (entry: SkillCatalogEntry) => {
    setMsg(`Downloading ${entry.name} from ${entry.repo}…`);
    try {
      const next = await skillsInstall(entry.id);
      setSkills(next);
      setMsg(`${entry.name} installed and enabled. Invoke it with /${entry.id} or just ask — the agent matches skills by description.`);
      flash(`${entry.name} skill installed`);
    } catch (e) { setMsg(String(e)); }
  };

  const addCustom = async () => {
    try {
      const next = await skillsSave({ id: '', ...custom, enabled: true, source: 'custom' });
      setSkills(next); setShowCustom(false);
      setCustom({ name: '', description: '', instructions: '' });
      setMsg('Skill saved and enabled.');
    } catch (e) { setMsg(String(e)); }
  };

  return (
    <div className="pt-models">
      <div className="pt-models-head"><span>Skills</span>
        <button type="button" className="pt-btn small" onClick={() => setShowCustom(!showCustom)}>Add custom</button></div>
      <span className="pt-field-hint">Instruction packs the agent follows when a request matches, or when you type /name. Library installs fetch the live SKILL.md from its GitHub repo (instructions only — companion scripts in a skill folder are not installed).</span>
      {skills.map((s) => (
        <div key={s.id} className="pt-models-head">
          <span>/{s.name} <span className="pt-field-hint">{s.description}{s.source && s.source !== 'custom' ? ` · ${s.source}` : ''}</span></span>
          <span className="pt-pick">
            <button type="button" className="pt-btn small" onClick={() => void skillsToggle(s.id, !s.enabled).then(setSkills).catch((e) => setMsg(String(e)))}>{s.enabled ? 'Disable' : 'Enable'}</button>
            <button type="button" className="pt-btn small" onClick={() => void skillsRemove(s.id).then(setSkills).catch((e) => setMsg(String(e)))}>Remove</button>
          </span>
        </div>
      ))}
      {showCustom && (
        <div>
          <label>Name<input value={custom.name} spellCheck={false} placeholder="my-skill"
            onChange={(e) => setCustom({ ...custom, name: e.target.value })} /></label>
          <label>Description — when should the agent use it?<input value={custom.description}
            onChange={(e) => setCustom({ ...custom, description: e.target.value })} /></label>
          <label>Instructions<textarea rows={5} value={custom.instructions}
            onChange={(e) => setCustom({ ...custom, instructions: e.target.value })} /></label>
          <button type="button" className="pt-btn small solid" onClick={() => void addCustom()}>Save skill</button>
        </div>
      )}
      <div className="pt-models-head"><span>Skills library</span></div>
      <label>Search popular skills<input value={query} spellCheck={false} placeholder="debugging, design, react…"
        onChange={(e) => setQuery(e.target.value)} /></label>
      {shown.map((e) => (
        <div key={e.id}>
          <div className="pt-models-head">
            <span>{e.name} <span className="pt-field-hint">{e.category} · {e.description}</span></span>
            <button type="button" className="pt-btn small" disabled={installedIds.has(e.id)}
              onClick={() => void install(e)}>{installedIds.has(e.id) ? 'Installed' : 'Install'}</button>
          </div>
          <div className="pt-field-hint">{e.repo}</div>
        </div>
      ))}
      {msg && <span className="pt-field-hint">{msg}</span>}
    </div>
  );
}
