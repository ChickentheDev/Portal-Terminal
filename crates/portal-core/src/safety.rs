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
//!   The power words are matched in command position, through wrappers
//!   (`sudo -u root`, `env X=1`, `timeout 5`, `xargs`, `busybox`, `time`),
//!   after `then`/`do`/`{`, and inside `sh -c "…"` (Timmy's QA M2).
//!   `tests/golden/adversarial.txt` pins all of this.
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

/// A command-position prefix shared by the power and shred rules: the point
/// where a shell would start reading a new command. That is the string start,
/// after `; & | ( { `` ` newline` or `$(`, after the keywords `then do else elif
/// if while until`, or just inside the quotes of `sh -c "…"` / `bash -lc '…'`.
const CMD_START: &str = r#"(?:^|[;&|({`\n]|\$\(|\b(?:then|do|else|elif|if|while|until)\b|\b(?:(?:ba|z|da|k|fi|c|tc|a|mk|pdk)?sh)\s+(?:-\S+\s+)*-[a-zA-Z]*c\s+["']?)\s*"#;

/// Wrapper commands that run their argument as a command, each with its own
/// options (`sudo -u root`, `timeout 5`, `env FOO=1`, `xargs -n1`, …). Zero or
/// more may precede the real command.
const WRAPPERS: &str = r#"(?:(?:sudo|doas|pkexec|exec|env|nohup|time|timeout|nice|ionice|xargs|busybox|command|builtin|setsid|stdbuf|watch|eval)(?:\s+(?:-[^\s;&|()]+(?:\s+[\w@.:/=-]+)?|\w+=[^\s;&|()]*|\d+[smhd]?))*\s+)*"#;

/// An optional opening quote, then an optional directory prefix (`/sbin/`).
const PATH_PREFIX: &str = r#"["']?(?:/[\w.+-]+)*/?"#;

/// Name must not continue as a longer word or file name: `reboot-check.sh`,
/// `shutdown.txt`, `reboot.target` are not the command.
const WORD_END: &str = r#"(?![\w.\-])"#;

/// v0.4 additions: (id, pattern). Legacy rules report the id `v039`.
/// Rules built from the pieces above are in [`dynamic_extra`].
pub const EXTRA: &[(&str, &str)] = &[
    ("power", r"(?i)\b(?:systemctl|loginctl)\s+(?:-\S+\s+)*(?:poweroff|reboot|halt|kexec|suspend|hibernate)\b"),
    // D-03: power commands piped to a shell/at, run over ssh/at, or via find -exec.
    ("power", r#"(?i)\b(?:ssh|at)\b[^;&|\n]*(?:<<<|\s)["']?(?:/[\w.+-]+)*/?(?:shutdown|reboot|halt|poweroff)(?![\w.\-])"#),
    ("power", r"(?i)\bfind\b[^;&|\n]*-exec(?:dir)?\s+(?:sudo\s+)?(?:/[\w.+-]+)*/?(?:shutdown|reboot|halt|poweroff)(?![\w.\-])"),
    // B-05: shell piped from a remote script. Interpreters are blocked only
    // when they read the script from stdin (bare, `-`, `/dev/stdin`); data
    // filters such as `| python3 -m json.tool`, `| perl -pe …`, `| node -e …` pass.
    ("pipe-to-shell", r"(?i)\b(?:curl|wget|fetch)\b[^;&\n]*\|\s*(?:sudo\s+(?:-\S+(?:\s+\w+)?\s+)*)?(?:env\s+(?:\w+=\S*\s+)*)?(?:busybox\s+)?(?:(?:ba|z|da|k|fi|c|tc|a|mk|pdk)?sh)\b"),
    ("pipe-to-shell", r"(?i)\b(?:curl|wget|fetch)\b[^;&\n]*\|\s*(?:sudo\s+(?:-\S+(?:\s+\w+)?\s+)*)?(?:python[0-9.]*|perl|ruby|node)(?:\s+-[uEsSBdqvI]+)*(?:\s*$|\s*[;&|)\n<]|\s+-(?:\s|$)|\s+/dev/stdin)"),
    ("pipe-to-shell", r"(?i)\b(?:(?:ba|z|da|k|fi|a)?sh|source|\.)\s+<\(\s*(?:curl|wget)\b"),
    // `sh -c "$(curl …)"`, `eval "$(curl …)"`, backtick forms.
    ("pipe-to-shell", r#"(?i)\b(?:eval|source|\.|(?:(?:ba|z|da|k|fi|a)?sh)(?:\s+-\S+)*\s+-[a-zA-Z]*c)\s+["']?(?:\$\(|`)\s*(?:curl|wget|fetch)\b"#),
    // B-05: destructive git (`--force` anywhere, short flags containing f).
    ("git-reset-hard", r"(?i)\bgit\b[^;&|\n]*\breset\b[^;&|\n]*\s--hard\b"),
    ("git-clean", r"(?i)\bgit\b[^;&|\n]*\bclean\b[^;&|\n]*\s(?:--force\b|-[a-zA-Z]*f)"),
    ("git-push-force", r"(?i)\bgit\b[^;&|\n]*\bpush\b[^;&|\n]*(?:\s--force(?![-\w])|\s-[a-zA-Z]*f\b|\s\+\S)"),
    // B-05: rm -r with a quoted absolute/home path.
    ("rm-quoted", r#"(?i)\brm\b[^;&|\n]*-[a-zA-Z]*[rR][^;&|\n]*\s["'](?:/|~|\$HOME)"#),
    // Signal every process: `kill -9 -1`, `kill -- -1`, `kill -TERM -1`, `kill -s KILL -1`.
    ("kill-all", r"(?i)\bkill\s+(?:(?:-[sn]\s+\S+|-[a-z0-9]+|--)\s+)+-1(?![\w.])"),
    // Recursive chmod on / or ~ with any mode (`-R 000`, `000 -R`, `-R u-rwx`).
    ("chmod-home", r#"(?i)\bchmod\b(?=[^;&|\n]*\s(?:-[a-zA-Z]*(?-i:R)[a-zA-Z]*|--recursive)(?=\s))[^;&|\n]*\s["']?(?:/|~|\$HOME|\$\{HOME\})/?["']?\s*(?:$|[;&|])"#),
];

/// Rules assembled from the shared pieces (command position + wrappers).
fn dynamic_extra() -> Vec<(&'static str, String)> {
    let power = format!(
        r"(?i){CMD_START}{WRAPPERS}{PATH_PREFIX}(?:shutdown|reboot|halt|poweroff){WORD_END}"
    );
    // D-03 / D2-07: power word (not a filename like shutdown.md) piped to a shell,
    // wrapper+shell (/bin/sh, env sh, busybox sh, xargs sh -c), at, ssh, or sudo -i/-s.
    // D2-10: also `/usr/bin/env bash` (path-prefixed wrapper) and `su -c sh`;
    // but NOT `sh -n` / `bash -n` (syntax check only, executes nothing).
    let pipe_power = format!(
        r"(?i)(?<![\w.\-])(?:shutdown|reboot|halt|poweroff){WORD_END}[^;\n]*\|\s*(?:{WRAPPERS}{PATH_PREFIX}(?:(?:ba|z|da|k|fi|c|tc|a|mk|pdk)?sh|at|ssh){WORD_END}(?!\s+-[a-zA-Z]*n\b)|(?:/[\w.+-]+)*/?env\s+(?:\w+=\S*\s+)*{PATH_PREFIX}(?:(?:ba|z|da|k|fi|c|tc|a|mk|pdk)?sh){WORD_END}(?!\s+-[a-zA-Z]*n\b)|(?:/[\w.+-]+)*/?su\b[^;\n]*\s-c\b|sudo\s+(?:-\S+\s+)*-(?:[a-zA-Z]*[is])\b)"
    );
    let shred = format!(r"(?i){CMD_START}{WRAPPERS}{PATH_PREFIX}shred{WORD_END}");
    vec![("power", power), ("power", pipe_power), ("shred", shred)]
}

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
        v.extend(dynamic_extra().iter().map(|(id, p)| (*id, compile(p))));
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
        assert_eq!(current().len(), LEGACY.len() - 1 + EXTRA.len() + dynamic_extra().len());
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
        // D2-10 exact cases + neighbors.
        assert!(is_blocked("echo reboot | /usr/bin/env bash").is_some());
        assert!(is_blocked("echo reboot | su -c sh").is_some());
        assert!(is_blocked("echo reboot | sh -n").is_none());
        assert!(is_blocked("echo reboot | bash -n").is_none());
        assert!(is_blocked("echo reboot | env bash").is_some());
        assert!(is_blocked("echo shutdown | /bin/su root -c bash").is_some());
        assert!(is_blocked("echo reboot | /usr/bin/env FOO=1 sh").is_some());
        assert!(is_blocked("echo hi | sh -n").is_none());
    }
}
