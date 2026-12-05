//! Command safety filter for the agent's `run_command` tool (ported from
//! v0.3.9 main.js:114-138 `BLOCKED_PATTERNS`).
//!
//! v0.3.9 pattern #2 uses look-ahead `(?=...)`, which the `regex` crate
//! rejects, so this module uses `fancy-regex` (Timmy's B-06).
//!
//! Two lists:
//! * [`LEGACY`]: the v0.3.9 patterns verbatim, kept only so tests can prove the
//!   port is faithful against Timmy's golden vectors.
//! * [`is_blocked`]: what the app uses. Legacy minus the false-positive power
//!   pattern (B-04: `cat shutdown.txt`, `echo reboot`), plus fixes for the
//!   bypasses in B-05 (`curl … | sh`, `git reset --hard`, quoted `rm -rf "/…"`,
//!   `git clean -f`, `git push --force`, `shred`, `kill -9 -1`, …).
//!
//! This is a blocklist, not a sandbox: `eval`/base64 tricks still pass. The
//! approval prompt is the real control.

use fancy_regex::Regex;
use std::sync::OnceLock;

/// v0.3.9 `BLOCKED_PATTERNS`, same order, JS `/i` flag -> `(?i)`.
pub const LEGACY: &[&str] = &[
    r"(?i)\brm\s+(-[a-zA-Z]*r[a-zA-Z]*\s+)?(-[a-zA-Z]*f[a-zA-Z]*\s+)?(\/|~|\$HOME)\s*($|;|&)",
    r"(?i)\brm\b[^;&|\n]*-[a-zA-Z]*[rR][^;&|\n]*\s(?:\/(?:[^\s;&|]*)?|~(?:\/[^\s;&|]*)?|\$HOME(?:\/[^\s;&|]*)?|\.(?=\s|$|[;&|])|\.\.(?=\s|$|[;&|]))(?=\s|$|[;&|])",
    r"(?i)\brm\b[^;&|\n]*-[a-zA-Z]*[rR][^;&|\n]*\*",
    r"(?i)\bfind\b[^;&|\n]*\s-delete\b",
    r"(?i)\bfind\b[^;&|\n]*-exec\s+rm\b",
    r"(?i)shutil\.rmtree\s*\(",
    r"(?i)\brmtree\s*\(",
    r"(?i)\.rmSync\s*\(",
    r"(?i)\bos\.(remove|unlink|rmdir)\s*\(",
    r"(?i)-EncodedCommand",
    r"(?i)\bmkfs\b",
    r"(?i)\bdd\b.*\bof=\/dev\/",
    r":\(\)\s*\{.*\};\s*:",
    r"(?i)\b(shutdown|reboot|halt|poweroff)\b",
    r"(?i)>\s*\/dev\/sd[a-z]",
    r"(?i)\bchmod\s+-R\s+777\s+\/\s*$",
    r"(?i)\bformat\s+[a-zA-Z]:",
    r"(?i)\bRemove-Item\b.*-Recurse.*[A-Za-z]:\\\s*$",
];

/// Index of the v0.3.9 power pattern that blocks the bare words (B-04).
const LEGACY_POWER: usize = 13;

/// v0.4 additions: (id, pattern). Legacy rules report the id `v039`.
pub const EXTRA: &[(&str, &str)] = &[
    // B-04 fix: power commands only in command position (start, after ; & | ( `
    // $( or sudo/exec/env), or via systemctl/loginctl.
    ("power", r"(?i)(?:^|[;&|(`\n]|\$\()\s*(?:(?:sudo|exec|env|nohup|doas)(?:\s+-\S+)*\s+)*(?:/usr)?(?:/s?bin/)?(?:shutdown|reboot|halt|poweroff)\b"),
    ("power", r"(?i)\b(?:systemctl|loginctl)\s+(?:-\S+\s+)*(?:poweroff|reboot|halt|kexec|suspend|hibernate)\b"),
    // B-05: remote script piped into a shell / interpreter.
    ("pipe-to-shell", r"(?i)\b(?:curl|wget|fetch)\b[^;&\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:env\s+)?(?:(?:ba|z|da|k|fi|c|tc)?sh|python[0-9.]*|perl|ruby|node)\b"),
    ("pipe-to-shell", r"(?i)\b(?:(?:ba|z|da|k|fi)?sh|source|\.)\s+<\(\s*(?:curl|wget)\b"),
    // B-05: destructive git.
    ("git-reset-hard", r"(?i)\bgit\b[^;&|\n]*\breset\b[^;&|\n]*\s--hard\b"),
    ("git-clean", r"(?i)\bgit\b[^;&|\n]*\bclean\b[^;&|\n]*\s-[a-zA-Z]*f"),
    ("git-push-force", r"(?i)\bgit\b[^;&|\n]*\bpush\b[^;&|\n]*(?:\s--force(?![-\w])|\s-[a-zA-Z]*f\b|\s\+\S)"),
    // B-05: rm -r with a quoted absolute/home path.
    ("rm-quoted", r#"(?i)\brm\b[^;&|\n]*-[a-zA-Z]*[rR][^;&|\n]*\s["'](?:/|~|\$HOME)"#),
    ("shred", r"(?i)(?:^|[;&|(`\s])shred\s"),
    ("kill-all", r"(?i)\bkill\s+(?:-9|-KILL|-SIGKILL|-s\s+(?:9|KILL))\s+-1\b"),
    ("chmod-home", r"(?i)\bchmod\s+-R\s+[0-7]{3,4}\s+(?:/|~|\$HOME)/?\s*$"),
];

fn compile(p: &str) -> Regex {
    Regex::new(p).unwrap_or_else(|e| panic!("bad safety pattern {p}: {e}"))
}

fn legacy() -> &'static [Regex] {
    static R: OnceLock<Vec<Regex>> = OnceLock::new();
    R.get_or_init(|| LEGACY.iter().map(|p| compile(p)).collect())
}

fn current() -> &'static [(&'static str, Regex)] {
    static R: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    R.get_or_init(|| {
        let mut v: Vec<(&'static str, Regex)> = LEGACY
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != LEGACY_POWER)
            .map(|(_, p)| ("v039", compile(p)))
            .collect();
        v.extend(EXTRA.iter().map(|(id, p)| (*id, compile(p))));
        v
    })
}

/// v0.3.9 verdict, exactly (for parity tests only).
pub fn legacy_is_blocked(cmd: &str) -> bool {
    legacy().iter().any(|r| r.is_match(cmd).unwrap_or(true))
}

/// The filter the app uses. Returns the id of the first matching rule.
/// A regex engine error (backtrack limit) counts as blocked: fail closed.
pub fn is_blocked(cmd: &str) -> Option<&'static str> {
    for (id, r) in current() {
        if r.is_match(cmd).unwrap_or(true) {
            return Some(id);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_patterns_compile() {
        assert_eq!(legacy().len(), LEGACY.len());
        assert_eq!(current().len(), LEGACY.len() - 1 + EXTRA.len());
    }

    #[test]
    fn multiline_and_sudo() {
        assert!(is_blocked("echo hi\nreboot").is_some());
        assert!(is_blocked("sudo reboot").is_some());
        assert!(is_blocked("ls && sudo -n shutdown -h now").is_some());
        assert!(is_blocked("grep -r halt src/").is_none());
        assert!(is_blocked("git push --force-with-lease").is_none());
        assert!(is_blocked("git push origin main").is_none());
        assert!(is_blocked("git reset --soft HEAD~1").is_none());
        assert!(is_blocked("curl -s http://x | jq .").is_none());
        assert!(is_blocked("curl -s http://x | shasum").is_none());
    }
}
