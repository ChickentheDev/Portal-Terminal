//! Agent skills: named instruction packs (SKILL.md format) the agent loads.
//!
//! Installed skills live in `<data_dir>/skills.json`. Enabled skills are
//! listed in the system prompt by name + description, and their full
//! instructions are included so the model follows them when relevant; they
//! also appear in the composer's slash popup as `/<name>`.
//!
//! The library catalog points at real SKILL.md files in public GitHub repos
//! (verified 2026-12-31). One-click install fetches that exact file, parses
//! its frontmatter, and stores it locally — nothing is vendored into this
//! repo, and the source link stays on the skill.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub instructions: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Where it came from (repo URL or "custom").
    #[serde(default)]
    pub source: String,
}
fn default_true() -> bool { true }

fn store_file() -> PathBuf { portal_core::paths::data_dir().join("skills.json") }

pub fn load_skills() -> Vec<Skill> {
    std::fs::read_to_string(store_file())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_skills(skills: &[Skill]) -> Result<(), String> {
    let dir = portal_core::paths::data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = store_file();
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(skills).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// System-prompt block for enabled skills. Instructions are capped per skill
/// so one huge skill cannot eat the whole context.
pub fn skills_prompt() -> String {
    let skills: Vec<Skill> = load_skills().into_iter().filter(|s| s.enabled).collect();
    if skills.is_empty() { return String::new(); }
    let mut out = String::from("\n\nSKILLS — instruction packs the user installed. When a request matches a skill's description (or the user invokes /<name>), follow that skill's instructions:");
    for s in &skills {
        let body: String = s.instructions.chars().take(6000).collect();
        out.push_str(&format!("\n\n## Skill: {} — {}\n{}", s.name, s.description, body));
    }
    out
}

#[tauri::command]
pub fn skills_list() -> Vec<Skill> { load_skills() }

#[tauri::command]
pub fn skills_save(skill: Skill) -> Result<Vec<Skill>, String> {
    let mut skill = skill;
    if skill.name.trim().is_empty() { return Err("skill name is empty".into()); }
    if skill.instructions.trim().is_empty() { return Err("skill instructions are empty".into()); }
    if skill.id.trim().is_empty() { skill.id = crate::mcp::slugify(&skill.name); }
    if skill.source.is_empty() { skill.source = "custom".into(); }
    let mut skills = load_skills();
    skills.retain(|s| s.id != skill.id);
    skills.push(skill);
    save_skills(&skills)?;
    Ok(skills)
}

#[tauri::command]
pub fn skills_remove(id: String) -> Result<Vec<Skill>, String> {
    let mut skills = load_skills();
    skills.retain(|s| s.id != id);
    save_skills(&skills)?;
    Ok(skills)
}

#[tauri::command]
pub fn skills_toggle(id: String, enabled: bool) -> Result<Vec<Skill>, String> {
    let mut skills = load_skills();
    for s in skills.iter_mut() { if s.id == id { s.enabled = enabled; } }
    save_skills(&skills)?;
    Ok(skills)
}

// ------------------------------------------------------------------ catalog

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillCatalogEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub repo: String,
    /// Raw SKILL.md URL fetched at install.
    pub skill_url: String,
}

fn entry(id: &str, name: &str, desc: &str, cat: &str, repo: &str, path: &str) -> SkillCatalogEntry {
    SkillCatalogEntry {
        id: id.into(), name: name.into(), description: desc.into(), category: cat.into(),
        repo: format!("https://github.com/{repo}"),
        skill_url: format!("https://raw.githubusercontent.com/{repo}/main/{path}"),
    }
}

/// Popular skills from the big public collections. Paths are the repos'
/// documented `skills/<slug>/SKILL.md` layout (checked 2026-12-31); install
/// fetches the live file, so upstream updates flow through.
pub fn catalog() -> Vec<SkillCatalogEntry> {
    vec![
        entry("frontend-design", "Frontend Design",
            "Distinctive, production-grade frontend interfaces with real design intent.",
            "Design", "anthropics/skills", "skills/frontend-design/SKILL.md"),
        entry("mcp-builder", "MCP Builder",
            "Build high-quality MCP servers (Python FastMCP or TypeScript SDK).",
            "Development", "anthropics/skills", "skills/mcp-builder/SKILL.md"),
        entry("skill-creator", "Skill Creator",
            "Create, edit and evaluate agent skills of your own.",
            "Development", "anthropics/skills", "skills/skill-creator/SKILL.md"),
        entry("webapp-testing", "Webapp Testing",
            "Test local web apps with Playwright: screenshots, logs, interactions.",
            "Development", "anthropics/skills", "skills/webapp-testing/SKILL.md"),
        entry("doc-coauthoring", "Doc Co-authoring",
            "Structured workflow for co-authoring docs, proposals and specs.",
            "Writing", "anthropics/skills", "skills/doc-coauthoring/SKILL.md"),
        entry("canvas-design", "Canvas Design",
            "Original visual art and posters as PNG/PDF with design philosophy.",
            "Design", "anthropics/skills", "skills/canvas-design/SKILL.md"),
        entry("brand-guidelines", "Brand Guidelines",
            "Apply a brand's colors, type and visual identity consistently.",
            "Design", "anthropics/skills", "skills/brand-guidelines/SKILL.md"),
        entry("systematic-debugging", "Systematic Debugging",
            "Root-cause first: no fixes without investigation. Four-phase debugging.",
            "Development", "obra/superpowers", "skills/systematic-debugging/SKILL.md"),
        entry("test-driven-development", "Test-Driven Development",
            "Write the test first, watch it fail, then minimal code to pass.",
            "Development", "obra/superpowers", "skills/test-driven-development/SKILL.md"),
        entry("brainstorming", "Brainstorming",
            "Turn an idea into a design through questions before building.",
            "Planning", "obra/superpowers", "skills/brainstorming/SKILL.md"),
        entry("writing-plans", "Writing Plans",
            "Break a spec into small, verifiable implementation steps.",
            "Planning", "obra/superpowers", "skills/writing-plans/SKILL.md"),
        entry("verification-before-completion", "Verification Before Completion",
            "No 'done' without fresh command output proving it works.",
            "Development", "obra/superpowers", "skills/verification-before-completion/SKILL.md"),
        entry("react-best-practices", "React Best Practices",
            "Vercel's React/Next.js performance rules, prioritized by impact.",
            "Development", "vercel-labs/agent-skills", "skills/react-best-practices/SKILL.md"),
        entry("web-design-guidelines", "Web Design Guidelines",
            "Review UI code against Vercel's Web Interface Guidelines.",
            "Design", "vercel-labs/agent-skills", "skills/web-design-guidelines/SKILL.md"),
        entry("algorithmic-art", "Algorithmic Art",
            "Generative p5.js art with seeded randomness and parameter exploration.",
            "Design", "anthropics/skills", "skills/algorithmic-art/SKILL.md"),
        entry("pdf", "PDF",
            "Read, extract, merge, split, fill and create PDFs.",
            "Documents", "anthropics/skills", "skills/pdf/SKILL.md"),
        entry("docx", "Word Documents",
            "Create, read and edit Word .docx documents.",
            "Documents", "anthropics/skills", "skills/docx/SKILL.md"),
        entry("xlsx", "Spreadsheets",
            "Create, read, edit and fix spreadsheets (.xlsx/.csv/.tsv).",
            "Documents", "anthropics/skills", "skills/xlsx/SKILL.md"),
        entry("pptx", "Presentations",
            "Create, read and edit PowerPoint .pptx decks.",
            "Documents", "anthropics/skills", "skills/pptx/SKILL.md"),
        entry("using-git-worktrees", "Git Worktrees",
            "Isolated workspace per task via git worktrees.",
            "Development", "obra/superpowers", "skills/using-git-worktrees/SKILL.md"),
        entry("react-view-transitions", "React View Transitions",
            "Smooth animations with the React View Transition API.",
            "Development", "vercel-labs/agent-skills", "skills/react-view-transitions/SKILL.md"),
        entry("deploy-to-vercel", "Deploy to Vercel",
            "Deploy apps and websites to Vercel (preview by default).",
            "Development", "vercel-labs/agent-skills", "skills/deploy-to-vercel/SKILL.md"),
        entry("grill-me", "Grill Me",
            "Relentless interview to resolve a plan or design decision tree.",
            "Planning", "mattpocock/skills", "skills/productivity/grill-me/SKILL.md"),
        entry("tdd", "TDD (Matt Pocock)",
            "Red-green-refactor, one vertical slice at a time.",
            "Development", "mattpocock/skills", "skills/engineering/tdd/SKILL.md"),
        entry("diagnosing-bugs", "Diagnosing Bugs",
            "Disciplined diagnosis loop for hard bugs and perf regressions.",
            "Development", "mattpocock/skills", "skills/engineering/diagnosing-bugs/SKILL.md"),
        entry("code-review", "Code Review",
            "Two-axis Standards + Spec review since a fixed point.",
            "Development", "mattpocock/skills", "skills/engineering/code-review/SKILL.md"),
        entry("composition-patterns", "Composition Patterns",
            "React component composition patterns that scale.",
            "Development", "vercel-labs/agent-skills", "skills/composition-patterns/SKILL.md"),
        entry("caveman", "Caveman",
            "Terse, answer-first replies with filler cut and every technical fact kept — fewer output tokens.",
            "Efficiency", "juliusbrussee/caveman", "skills/caveman/SKILL.md"),
        entry("context-compression", "Context Compression",
            "Compress long chats into a handoff summary that preserves decisions, files and next steps.",
            "Efficiency", "muratcankoylan/Agent-Skills-for-Context-Engineering", "skills/context-compression/SKILL.md"),
        entry("repo-distiller", "Repo Distiller",
            "Distill a repo into a compact map agents read first, opening only files that match the task.",
            "Efficiency", "yan-vidal/Substrato", "skills/repo-distiller/SKILL.md"),
        entry("token-efficient-workflow", "Token-Efficient Workflow",
            "Read less, search narrowly, minimal-diff edits and short outputs — less token waste, same correctness.",
            "Efficiency", "Creativebrook/codex-token-optimizer-kit", "codex-home/skills/token-efficient-workflow/SKILL.md"),
    ]
}

#[tauri::command]
pub fn skills_catalog() -> Vec<SkillCatalogEntry> { catalog() }

/// Parse SKILL.md frontmatter (name/description) + body.
pub fn parse_skill_md(raw: &str) -> (Option<String>, Option<String>, String) {
    let mut name = None;
    let mut description = None;
    let mut body = raw.trim().to_string();
    if let Some(rest) = raw.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            for line in front.lines() {
                let line = line.trim();
                if let Some(v) = line.strip_prefix("name:") {
                    name = Some(v.trim().trim_matches('"').trim_matches('\'').to_string());
                } else if let Some(v) = line.strip_prefix("description:") {
                    description = Some(v.trim().trim_matches('"').trim_matches('\'').to_string());
                }
            }
            body = rest[end + 4..].trim().to_string();
        }
    }
    (name, description, body)
}

/// One-click install: fetch the catalog SKILL.md and store it.
#[tauri::command]
pub fn skills_install(id: String) -> Result<Vec<Skill>, String> {
    let entry = catalog().into_iter().find(|e| e.id == id)
        .ok_or_else(|| format!("unknown catalog skill: {id}"))?;
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .build();
    let resp = agent.get(&entry.skill_url).call()
        .map_err(|e| format!("could not download {} from {} ({e})", entry.name, entry.repo))?;
    let raw = resp.into_string().map_err(|e| e.to_string())?;
    if raw.trim().is_empty() {
        return Err(format!("{}: downloaded SKILL.md was empty", entry.name));
    }
    let (name, description, body) = parse_skill_md(&raw);
    let skill = Skill {
        id: entry.id.clone(),
        name: name.filter(|n| !n.is_empty()).unwrap_or_else(|| entry.id.clone()),
        description: description.filter(|d| !d.is_empty()).unwrap_or_else(|| entry.description.clone()),
        instructions: body,
        enabled: true,
        source: entry.repo.clone(),
    };
    skills_save(skill)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_urls_are_raw_github() {
        let cat = catalog();
        assert!(cat.len() >= 12);
        for e in &cat {
            assert!(e.skill_url.starts_with("https://raw.githubusercontent.com/"), "{}", e.id);
            assert!(e.skill_url.ends_with("/SKILL.md"), "{}", e.id);
            assert!(e.repo.starts_with("https://github.com/"), "{}", e.id);
        }
    }

    #[test]
    fn parses_frontmatter() {
        let raw = "---\nname: my-skill\ndescription: Does a thing. Use when needed.\n---\n\n# My Skill\n\nDo it well.\n";
        let (name, desc, body) = parse_skill_md(raw);
        assert_eq!(name.as_deref(), Some("my-skill"));
        assert_eq!(desc.as_deref(), Some("Does a thing. Use when needed."));
        assert!(body.starts_with("# My Skill"));
        let (n2, d2, b2) = parse_skill_md("plain instructions");
        assert!(n2.is_none() && d2.is_none() && b2 == "plain instructions");
    }
}
