//! Headless PTY throughput: spawn /bin/sh through PtyManager, run a workload,
//! time until a sentinel arrives. Prints one JSON object.
//! usage: cargo run --release -p portal-core --example pty_throughput -- '<workload cmd>' [runs]
use portal_core::{OscEvent, PtyManager, SessionSink, SpawnOptions};
use std::sync::mpsc::{channel, Sender};
use std::time::{Duration, Instant};

struct Count(Sender<Vec<u8>>);
impl SessionSink for Count {
    fn data(&mut self, d: Vec<u8>) { let _ = self.0.send(d); }
    fn osc(&mut self, _: OscEvent) {}
    fn exit(&mut self, _: Option<i32>) {}
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let work = args.get(1).cloned().unwrap_or_else(|| "yes | head -n 2000000".into());
    let runs: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(3);
    let mut times = vec![];
    let mut bytes = 0usize;
    for _ in 0..runs {
        let m = PtyManager::new();
        let (tx, rx) = channel();
        let r = m.spawn(SpawnOptions { shell: Some("/bin/sh".into()), cols: 120, rows: 40, ..Default::default() }, Box::new(Count(tx))).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        while rx.try_recv().is_ok() {}
        let sentinel = "__PT_DONE_7f3a__";
        // `printf %s` + split string so the echoed command line never contains the sentinel.
        let cmd = format!("stty -echo; {work}; printf '%s%s\\n' __PT_DONE_ 7f3a__\n");
        let t0 = Instant::now();
        m.write(r.id, cmd.as_bytes()).unwrap();
        let mut tail: Vec<u8> = vec![];
        let mut n = 0usize;
        loop {
            let d = rx.recv_timeout(Duration::from_secs(120)).expect("timeout");
            n += d.len();
            tail.extend_from_slice(&d);
            if tail.len() > 64 { tail.drain(..tail.len() - 64); }
            if tail.windows(sentinel.len()).any(|w| w == sentinel.as_bytes()) { break; }
        }
        times.push(t0.elapsed().as_secs_f64());
        bytes = n;
        m.kill_all();
    }
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let med = times[times.len() / 2];
    println!(
        "{{\"impl\":\"rust-portable-pty\",\"workload\":{:?},\"runs\":{},\"median_s\":{:.3},\"min_s\":{:.3},\"bytes\":{},\"mb_per_s\":{:.1}}}",
        work, runs, med, times[0], bytes, bytes as f64 / med / 1e6
    );
}
