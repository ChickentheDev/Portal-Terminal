//! Integration tests: real shells in real PTYs.
use portal_core::{OscEvent, PtyManager, SessionSink, SpawnOptions};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::time::{Duration, Instant};

#[derive(Debug)]
enum Ev { Data(Vec<u8>), Osc(OscEvent), Exit(Option<i32>) }

struct ChanSink(Sender<Ev>);
impl SessionSink for ChanSink {
    fn data(&mut self, d: Vec<u8>) { let _ = self.0.send(Ev::Data(d)); }
    fn osc(&mut self, e: OscEvent) { let _ = self.0.send(Ev::Osc(e)); }
    fn exit(&mut self, c: Option<i32>) { let _ = self.0.send(Ev::Exit(c)); }
}

struct Probe { rx: Receiver<Ev>, out: Vec<u8>, osc: Vec<OscEvent>, exit: Option<Option<i32>> }
impl Probe {
    fn pump(&mut self, until: Duration) {
        if let Ok(ev) = self.rx.recv_timeout(until) { self.take(ev); }
        while let Ok(ev) = self.rx.try_recv() { self.take(ev); }
    }
    fn take(&mut self, ev: Ev) {
        match ev { Ev::Data(d) => self.out.extend(d), Ev::Osc(e) => self.osc.push(e), Ev::Exit(c) => self.exit = Some(c) }
    }
    fn text(&self) -> String { String::from_utf8_lossy(&self.out).into_owned() }
    fn wait_for(&mut self, needle: &str, secs: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            if self.text().contains(needle) { return true; }
            self.pump(Duration::from_millis(50));
        }
        self.text().contains(needle)
    }
    fn wait_exit(&mut self, secs: u64) -> Option<Option<i32>> {
        let end = Instant::now() + Duration::from_secs(secs);
        while self.exit.is_none() && Instant::now() < end { self.pump(Duration::from_millis(50)); }
        self.exit
    }
}

fn sh_opts() -> SpawnOptions {
    SpawnOptions { shell: Some("/bin/sh".into()), env: vec![("PS1".into(), "$ ".into())], ..Default::default() }
}

fn spawn(m: &PtyManager, opts: SpawnOptions) -> (u32, Probe) {
    let (tx, rx) = channel();
    let r = m.spawn(opts, Box::new(ChanSink(tx))).expect("spawn");
    (r.id, Probe { rx, out: vec![], osc: vec![], exit: None })
}

#[test]
fn echo_roundtrip() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, sh_opts());
    m.write(id, b"echo hello-$((40+2))\n").unwrap();
    assert!(p.wait_for("hello-42", 10), "output was: {:?}", p.text());
    m.kill(id).unwrap();
}

#[test]
fn resize_reaches_the_shell() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, SpawnOptions { cols: 80, rows: 24, ..sh_opts() });
    m.resize(id, 123, 45).unwrap();
    assert_eq!(m.size(id).unwrap(), (123, 45));
    m.write(id, b"stty size\n").unwrap();
    assert!(p.wait_for("45 123", 10), "output was: {:?}", p.text());
    m.kill(id).unwrap();
}

#[test]
fn kill_reports_exit_and_removes_session() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, sh_opts());
    assert!(m.list().contains(&id));
    m.kill(id).unwrap();
    assert!(p.wait_exit(10).is_some(), "no exit event");
    assert!(!m.list().contains(&id));
    assert!(m.write(id, b"x").is_err());
}

#[test]
fn exit_code_is_reported() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, sh_opts());
    m.write(id, b"exit 3\n").unwrap();
    assert_eq!(p.wait_exit(10), Some(Some(3)));
}

#[test]
fn multiple_sessions_are_isolated() {
    let m = PtyManager::new();
    let mut s: Vec<(u32, Probe)> = (0..3).map(|_| spawn(&m, sh_opts())).collect();
    let ids: Vec<u32> = s.iter().map(|x| x.0).collect();
    assert_eq!(ids.len(), 3);
    assert!(ids[0] != ids[1] && ids[1] != ids[2]);
    for (i, (id, _)) in s.iter().enumerate() {
        m.write(*id, format!("echo session-{}-$((1+{}))\n", i, i).as_bytes()).unwrap();
    }
    for (i, (_, p)) in s.iter_mut().enumerate() {
        assert!(p.wait_for(&format!("session-{}-{}", i, 1 + i), 10));
        for j in 0..3 { if j != i { assert!(!p.text().contains(&format!("session-{}-{}", j, 1 + j))); } }
    }
    m.kill_all();
    for (_, p) in s.iter_mut() { assert!(p.wait_exit(10).is_some()); }
}

#[test]
fn missing_cwd_falls_back_to_home() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, SpawnOptions { cwd: Some("/definitely/not/here".into()), ..sh_opts() });
    m.write(id, b"echo \"cwd=$(pwd)=\"\n").unwrap();
    let home = dirs_home();
    assert!(p.wait_for(&format!("cwd={}=", home), 10), "output was: {:?}", p.text());
    m.kill(id).unwrap();
}

fn dirs_home() -> String { std::env::var("HOME").unwrap() }

#[test]
fn bash_shell_integration_emits_osc133() {
    if !std::path::Path::new("/bin/bash").exists() { return; }
    let idir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../shell-integration");
    let home = tempfile::tempdir().unwrap(); // no user .bashrc noise
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, SpawnOptions {
        shell: Some("/bin/bash".into()),
        integration_dir: Some(idir),
        env: vec![("HOME".into(), home.path().to_string_lossy().into_owned())],
        ..Default::default()
    });
    std::thread::sleep(Duration::from_millis(300));
    m.write(id, b"false\n").unwrap();
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end && !p.osc.iter().any(|e| matches!(e, OscEvent::D { code: Some(1) })) {
        p.pump(Duration::from_millis(50));
    }
    assert!(p.osc.contains(&OscEvent::E { command: "false".into() }), "osc: {:?}", p.osc);
    assert!(p.osc.contains(&OscEvent::C));
    assert!(p.osc.contains(&OscEvent::D { code: Some(1) }), "osc: {:?}", p.osc);
    assert!(p.osc.contains(&OscEvent::A));
    m.kill(id).unwrap();
}

#[test]
fn flow_control_pauses_until_acked() {
    let m = PtyManager::new();
    let (id, mut p) = spawn(&m, SpawnOptions { flow_control: true, ..sh_opts() });
    // ~6 MB of output; stty -echo keeps the count clean.
    m.write(id, b"stty -echo; head -c 6000000 /dev/zero | tr '\\0' 'x'; echo; echo FLOW-$((1+1))DONE\n").unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    p.pump(Duration::from_millis(10));
    let stalled = p.out.len();
    assert!(stalled < 3_000_000, "should stall near the watermark, got {stalled}");
    assert!(stalled >= portal_core::pty::HIGH_WATERMARK / 2, "got too little: {stalled}");
    // Now ack everything as it arrives.
    let end = Instant::now() + Duration::from_secs(20);
    let mut acked = 0usize;
    while Instant::now() < end && !p.text().contains("FLOW-2DONE") {
        let n = p.out.len() - acked;
        if n > 0 { m.ack(id, n).unwrap(); acked += n; }
        p.pump(Duration::from_millis(20));
    }
    assert!(p.text().contains("FLOW-2DONE"));
    assert!(p.out.len() > 6_000_000);
    m.kill(id).unwrap();
}

#[test]
fn osc_events_keep_stream_order() {
    // A marker printed between two words must arrive after the first word's bytes.
    struct OrderSink(Sender<String>);
    impl SessionSink for OrderSink {
        fn data(&mut self, d: Vec<u8>) { let _ = self.0.send(format!("D:{}", String::from_utf8_lossy(&d))); }
        fn osc(&mut self, e: OscEvent) { let _ = self.0.send(format!("O:{:?}", e)); }
        fn exit(&mut self, _: Option<i32>) {}
    }
    let m = PtyManager::new();
    let (tx, rx) = channel();
    let r = m.spawn(sh_opts(), Box::new(OrderSink(tx))).unwrap();
    m.write(r.id, b"printf 'BEFORE\\033]133;D;7\\007AFTER\\n'\n").unwrap();
    let mut log = String::new();
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end && !(log.contains("AFTER\r\n") && log.contains("O:D")) {
        if let Ok(s) = rx.recv_timeout(Duration::from_millis(50)) { log.push_str(&s); log.push('|'); }
    }
    let marker = log.find("O:D { code: Some(7) }").expect(&log);
    let before = log.rfind("BEFORE").unwrap();
    let after = log.rfind("AFTER").unwrap();
    assert!(before < marker && marker < after, "{log}");
    m.kill(r.id).unwrap();
}
