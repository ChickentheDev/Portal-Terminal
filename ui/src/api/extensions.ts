// MCP servers + skills library (src-tauri/src/mcp.rs, skills.rs).
// Env/header secret values never come back from Rust — views carry key names.
import { inTauri, invoke as tauriInvoke } from './transport';
const invoke = <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  inTauri() ? tauriInvoke<T>(cmd, args) : Promise.reject(new Error('MCP/skills need the desktop app'));

export interface McpServerView {
  id: string; name: string; transport: 'stdio' | 'http';
  command: string; args: string[]; envKeys: string[];
  url: string; headerKeys: string[]; enabled: boolean; source: string;
}
export interface McpServerInput {
  id: string; name: string; transport: 'stdio' | 'http';
  command: string; args: string[]; env: Record<string, string>;
  url: string; headers: Record<string, string>; enabled: boolean; source: string;
}
export interface CatalogPrompt { key: string; label: string; required: boolean; isHeader: boolean }
export interface McpCatalogEntry {
  id: string; name: string; description: string; category: string; repo: string;
  transport: 'stdio' | 'http'; command: string; args: string[]; url: string;
  prompts: CatalogPrompt[]; argPrompt: CatalogPrompt | null; note: string;
}
export interface McpTestResult { ok: boolean; message: string; tools: string[] }

export const mcpList = () => invoke<McpServerView[]>('mcp_list');
export const mcpSave = (server: McpServerInput) => invoke<McpServerView[]>('mcp_save', { server });
export const mcpRemove = (id: string) => invoke<McpServerView[]>('mcp_remove', { id });
export const mcpToggle = (id: string, enabled: boolean) => invoke<McpServerView[]>('mcp_toggle', { id, enabled });
export const mcpTest = (id: string) => invoke<McpTestResult>('mcp_test', { id });
export const mcpCatalog = () => invoke<McpCatalogEntry[]>('mcp_catalog');
export const mcpInstall = (id: string, values: Record<string, string>) =>
  invoke<McpServerView[]>('mcp_install', { id, values });

export interface Skill {
  id: string; name: string; description: string; instructions: string;
  enabled: boolean; source: string;
}
export interface SkillCatalogEntry {
  id: string; name: string; description: string; category: string;
  repo: string; skillUrl: string;
}
export const skillsList = () => invoke<Skill[]>('skills_list');
export const skillsSave = (skill: Skill) => invoke<Skill[]>('skills_save', { skill });
export const skillsRemove = (id: string) => invoke<Skill[]>('skills_remove', { id });
export const skillsToggle = (id: string, enabled: boolean) => invoke<Skill[]>('skills_toggle', { id, enabled });
export const skillsCatalog = () => invoke<SkillCatalogEntry[]>('skills_catalog');
export const skillsInstall = (id: string) => invoke<Skill[]>('skills_install', { id });

export const diffRevert = (revertId: string) => invoke<string>('diff_revert', { revertId });
export const diffKeep = (revertId: string) => invoke<boolean>('diff_keep', { revertId });
