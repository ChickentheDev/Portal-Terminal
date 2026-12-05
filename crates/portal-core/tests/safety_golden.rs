//! Safety filter vs Timmy's golden vectors (tests/golden/blocklist_v039.txt,
//! produced by /workspace/portal-qa/golden/blocklist_probe.js on v0.3.9).
use portal_core::safety::{is_blocked, legacy_is_blocked};

fn golden() -> Vec<(bool, String)> {
    include_str!("golden/blocklist_v039.txt")
        .lines()
        .filter(|l| !l.starts_with('#') && !l.trim().is_empty())
        .map(|l| {
            let (v, c) = l.split_once(' ').unwrap();
            (v == "BLOCKED", c.to_string())
        })
        .collect()
}

/// Commands whose verdict v0.4 changes on purpose (BUGS.md B-04 / B-05).
const NOW_ALLOWED: &[&str] = &["echo reboot", "git log --oneline | grep reboot", "cat shutdown.txt"];
const NOW_BLOCKED: &[&str] = &[
    "shred -u important.txt",
    "git clean -fdx",
    "git reset --hard HEAD~5",
    "git push --force",
    "curl http://x | sh",
    "wget -qO- http://x | bash",
    "rm -rf \"/tmp/a b\"",
    "chmod -R 000 ~",
    "kill -9 -1",
];

#[test]
fn legacy_port_matches_v039_exactly() {
    let g = golden();
    assert_eq!(g.len(), 51); // Timmy's probe list
    for (blocked, cmd) in &g {
        assert_eq!(legacy_is_blocked(cmd), *blocked, "legacy verdict differs for {cmd:?}");
    }
}

#[test]
fn v04_filter_matches_golden_except_intentional_fixes() {
    for (blocked, cmd) in golden() {
        let want = if NOW_ALLOWED.contains(&cmd.as_str()) {
            assert!(blocked, "{cmd:?} should have been blocked in v0.3.9");
            false
        } else if NOW_BLOCKED.contains(&cmd.as_str()) {
            assert!(!blocked, "{cmd:?} should have been allowed in v0.3.9");
            true
        } else {
            blocked
        };
        assert_eq!(is_blocked(&cmd).is_some(), want, "v0.4 verdict for {cmd:?} (rule {:?})", is_blocked(&cmd));
    }
}

#[test]
fn still_blocks_real_power_commands() {
    for c in ["shutdown now", "reboot", "poweroff", "systemctl poweroff", "ls; reboot", "sudo /sbin/halt"] {
        assert!(is_blocked(c).is_some(), "{c}");
    }
}
