//! Streaming OSC 133 parser for the raw PTY byte stream (port of v0.3.9
//! `osc133.js`). Bytes pass through untouched; the parser only observes.
//!
//! Markers: A prompt start, B prompt end, C command output start,
//! D;<code> command finished, E;<escaped command line>.
//! The E payload is escaped by the shell scripts (backslash, \n, \r, \a, \e).

use serde::Serialize;

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
/// Cap on buffered bytes while waiting for a terminator (v0.3.9: 65536).
pub const MAX_PENDING: usize = 65536;

/// One OSC 133 marker. Serialized as `{ "kind": "A" }`, `{ "kind": "D", "code": 0 }`,
/// `{ "kind": "E", "command": "ls" }` — the same shape v0.3.9 sent on `term-osc`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind")]
pub enum OscEvent {
    A,
    B,
    C,
    D { code: Option<i32> },
    E { command: String },
}

/// Unescape the E payload: `\\`, `\n`, `\r`, `\a`, `\e`; trailing whitespace trimmed.
pub fn unescape_command(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.peek().copied() {
                Some('\\') => { out.push('\\'); it.next(); }
                Some('n') => { out.push('\n'); it.next(); }
                Some('r') => { out.push('\r'); it.next(); }
                Some('a') => { out.push('\x07'); it.next(); }
                Some('e') => { out.push('\x1b'); it.next(); }
                _ => out.push(c),
            }
        } else {
            out.push(c);
        }
    }
    out.trim_end().to_string()
}

/// Incremental parser. Feed arbitrary chunks; sequences split across
/// chunks are reassembled. Non-133 OSC sequences are skipped.
#[derive(Default)]
pub struct Osc133Parser {
    pending: Vec<u8>,
}

impl Osc133Parser {
    pub fn new() -> Self { Self::default() }

    /// Feed a chunk; returns the markers completed by it, in order.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<OscEvent> {
        self.feed_with_offsets(chunk).into_iter().map(|(_, e)| e).collect()
    }

    /// Like [`feed`](Self::feed), but each marker comes with the offset in
    /// `chunk` just past its terminator, so the caller can split the bytes
    /// exactly at marker boundaries (precise command-block output capture).
    pub fn feed_with_offsets(&mut self, chunk: &[u8]) -> Vec<(usize, OscEvent)> {
        let mut events = Vec::new();
        // Fast path: nothing pending and no ESC in the chunk.
        if self.pending.is_empty() && !chunk.contains(&ESC) {
            return events;
        }
        // D-02 flood path: ANSI-colored output is full of ESC but has no OSC
        // introducer (ESC ]). Skip the pending copy/scan entirely; only a
        // trailing ESC can start a sequence in the next chunk.
        if self.pending.is_empty() && find(chunk, &[ESC, b']']).is_none() {
            if chunk.last() == Some(&ESC) { self.pending.push(ESC); }
            return events;
        }
        // Bytes of `pending` that came from earlier chunks, and bytes drained
        // since; together they map pending positions back to chunk offsets.
        let base = self.pending.len();
        let mut drained = 0usize;
        self.pending.extend_from_slice(chunk);
        if self.pending.len() > MAX_PENDING {
            match find_last(&self.pending, &[ESC, b']']) {
                Some(cut) => { self.pending.drain(..cut); drained += cut; }
                None => { drained += self.pending.len(); self.pending.clear(); }
            }
            if self.pending.len() > MAX_PENDING { drained += self.pending.len(); self.pending.clear(); }
        }
        loop {
            let start = match find(&self.pending, &[ESC, b']']) {
                Some(s) => s,
                None => {
                    let keep_esc = self.pending.last() == Some(&ESC);
                    self.pending.clear();
                    if keep_esc { self.pending.push(ESC); }
                    return events;
                }
            };
            let mut end = None;
            let mut i = start + 2;
            while i < self.pending.len() {
                if self.pending[i] == BEL { end = Some((i, 1)); break; }
                if self.pending[i] == ESC && self.pending.get(i + 1) == Some(&b'\\') { end = Some((i, 2)); break; }
                i += 1;
            }
            let (end, end_len) = match end {
                Some(e) => e,
                None => { self.pending.drain(..start); return events; }
            };
            let payload = self.pending[start + 2..end].to_vec();
            self.pending.drain(..end + end_len);
            drained += end + end_len;
            let off = drained.saturating_sub(base).min(chunk.len());
            if let Some(rest) = payload.strip_prefix(b"133;") {
                let mut parts = rest.splitn(2, |b| *b == b';');
                let kind = parts.next().unwrap_or_default();
                let arg = parts.next();
                match kind {
                    b"A" => events.push((off, OscEvent::A)),
                    b"B" => events.push((off, OscEvent::B)),
                    b"C" => events.push((off, OscEvent::C)),
                    b"D" => {
                        let code = arg
                            .and_then(|a| std::str::from_utf8(a).ok())
                            .map(|s| s.split(';').next().unwrap_or(""))
                            .and_then(parse_leading_int);
                        events.push((off, OscEvent::D { code }));
                    }
                    b"E" => {
                        let raw = String::from_utf8_lossy(arg.unwrap_or_default()).into_owned();
                        events.push((off, OscEvent::E { command: unescape_command(&raw) }));
                    }
                    _ => {}
                }
            }
        }
    }
}

/// parseInt semantics: optional sign + leading digits.
fn parse_leading_int(s: &str) -> Option<i32> {
    let s = s.trim_start();
    let (neg, digits) = match s.strip_prefix('-') { Some(r) => (true, r), None => (false, s.strip_prefix('+').unwrap_or(s)) };
    let d: String = digits.chars().take_while(|c| c.is_ascii_digit()).collect();
    if d.is_empty() { return None; }
    d.parse::<i64>().ok().map(|v| if neg { -v } else { v }).map(|v| v.clamp(i32::MIN as i64, i32::MAX as i64) as i32)
}

fn find(h: &[u8], n: &[u8]) -> Option<usize> { h.windows(n.len()).position(|w| w == n) }
fn find_last(h: &[u8], n: &[u8]) -> Option<usize> { h.windows(n.len()).rposition(|w| w == n) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_kinds() {
        let mut p = Osc133Parser::new();
        let ev = p.feed(b"\x1b]133;A\x07prompt$ \x1b]133;B\x07\x1b]133;E;ls -la\x07\x1b]133;C\x07out\x1b]133;D;2\x07");
        assert_eq!(ev, vec![OscEvent::A, OscEvent::B, OscEvent::E { command: "ls -la".into() }, OscEvent::C, OscEvent::D { code: Some(2) }]);
    }

    #[test]
    fn handles_split_sequences_and_st_terminator() {
        let mut p = Osc133Parser::new();
        assert!(p.feed(b"abc\x1b").is_empty());
        assert!(p.feed(b"]133;D;").is_empty());
        assert_eq!(p.feed(b"130\x1b\\"), vec![OscEvent::D { code: Some(130) }]);
    }

    #[test]
    fn unescapes_and_decodes_utf8() {
        let mut p = Osc133Parser::new();
        let ev = p.feed("\x1b]133;E;echo \\\\ caf\u{e9}\\nnext \x07".as_bytes());
        assert_eq!(ev, vec![OscEvent::E { command: "echo \\ caf\u{e9}\nnext".into() }]);
    }

    #[test]
    fn ignores_other_osc_and_bad_codes() {
        let mut p = Osc133Parser::new();
        let ev = p.feed(b"\x1b]0;title\x07\x1b]133;D;x\x07\x1b]133;Z\x07");
        assert_eq!(ev, vec![OscEvent::D { code: None }]);
    }

    #[test]
    fn caps_garbage() {
        let mut p = Osc133Parser::new();
        let mut junk = b"\x1b]".to_vec();
        junk.extend(std::iter::repeat(b'x').take(MAX_PENDING + 10));
        assert!(p.feed(&junk).is_empty());
        assert_eq!(p.feed(b"\x1b]133;A\x07"), vec![OscEvent::A]);
    }

    #[test]
    fn offsets_split_exactly_at_markers() {
        let mut p = Osc133Parser::new();
        let chunk = b"out1\x1b]133;D;0\x07\x1b]133;A\x07$ ";
        let ev = p.feed_with_offsets(chunk);
        assert_eq!(ev, vec![(14, OscEvent::D { code: Some(0) }), (22, OscEvent::A)]);
        // split across chunks: the offset lands inside the second chunk
        let mut p = Osc133Parser::new();
        assert!(p.feed_with_offsets(b"ab\x1b]13").is_empty());
        assert_eq!(p.feed_with_offsets(b"3;C\x07tail"), vec![(4, OscEvent::C)]);
    }

    #[test]
    fn serializes_like_v039() {
        assert_eq!(serde_json::to_string(&OscEvent::D { code: Some(1) }).unwrap(), r#"{"kind":"D","code":1}"#);
        assert_eq!(serde_json::to_string(&OscEvent::A).unwrap(), r#"{"kind":"A"}"#);
    }
}
