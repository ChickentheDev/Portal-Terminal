#!/usr/bin/env python3
"""Generates PARITY.md (Greg's tracker) from the two QA inventories it builds on:
  * /workspace/portal-terminal-notes/PARITY_CHECKLIST.md  (teammate, ~36 lines)  -> C-xx rows
  * /workspace/portal-qa/PARITY.md (Timmy: X-01..X-11 corrections, P-001..P-118) -> P-xxx rows
Details and test methods stay in those files (referenced, not copied). This
script owns only: milestone, status, v0.4 notes, plus G-xx (rewrite-only) rows,
the IPC/event map and the bug decisions. Edit the tables below, re-run:
  python3 tools/gen_parity.py > PARITY.md"""
import collections, re

CHECK = '/workspace/portal-terminal-notes/PARITY_CHECKLIST.md'
TIMMY = '/workspace/portal-qa/PARITY.md'
M = {'1': 'dev1', '2': 'dev2', '3': 'dev3', '4': 'dev4', 'G': 'v0.4.0'}

# --- P rows: id -> (milestone, status, note) --------------------------------
P = {}
def p(ids, ms, st, note=''):
    for i in ids: P[i] = (M[ms], st, note)
R = lambda a, b: [f'P-{i:03d}' for i in range(a, b + 1)]
p(['P-001'], '1', 'done', 'tauri.conf.json: 1180x760, min 640x460, bg #000, title "Portal Terminal"')
p(['P-002'], '1', 'done', 'zoom Ctrl+=/+/-/0 (Electron levels 1.2^n, persisted), reload = Ctrl+Shift+R (Ctrl+R stays bash reverse-search); no DevTools/F11 in release')
p(['P-003'], '4', 'todo', 'tauri-plugin-opener, http(s) only; webview navigation blocked')
p(['P-004'], 'G', 'todo', 'decide: tauri-plugin-single-instance (fixes B-09)')
p(['P-005'], '1', 'partial', 'PTYs SIGHUP->SIGKILL on RunEvent::Exit done; chat runs/ollama child in dev4')
p(['P-006'], '1', 'done', 'N/A: no Chromium; WebKitGTK sandbox kept on (B-16 fixed)')
p(['P-007'], '1', 'done', 'strict CSP in tauri.conf.json; no webview fetches, all network in Rust')
p(['P-008'], '1', 'done', 'shell-integration/ bundled as resource, dev fallback to repo copy; pty_bridge.py gone')
p(['P-009'], 'G', 'todo', 'install.sh copies instead of moving (B-17)')
p(['P-010'], 'G', 'partial', 'tauri bundle targets deb/rpm/appimage configured, no python3 dependency')
p(['P-011', 'P-012', 'P-014', 'P-015'], '4', 'todo')
p(['P-013'], '2', 'todo', 'with settings UI')
p(['P-016', 'P-017'], '1', 'done', 'Ctrl+Shift+T is a capture-phase app shortcut (works from any focus)')
p(['P-018'], '1', 'done', 'dev1: terminal focus; making it app-wide is a B-10 decision for Sam')
p(['P-019', 'P-028', 'P-069'], '2', 'todo', 'search addon already loaded')
p(['P-020', 'P-021'], '1', 'done', 'clipboard via navigator.clipboard; plugin in dev2 if WebKitGTK denies read')
p(['P-022', 'P-023', 'P-068'], '2', 'todo', 'nano autocomplete')
p(['P-024', 'P-026', 'P-027'], '4', 'todo')
p(['P-025'], '4', 'todo', 'palette mostly chat/model actions')
p(['P-029'], '3', 'todo')
p(['P-030'], '1', 'done', 'all handlers accept metaKey')
p(['P-031', 'P-034'], '1', 'done', 'portal-core::settings defaults/normalized')
p(['P-032'], '1', 'done', 'same clamps; B-12 upper clamps still open')
p(['P-033'], '4', 'todo', 'needs ollamahost port; dev1 keeps host as-is')
p(['P-035'], '1', 'partial', 'typed bools; string "false" is a type error on settings_set instead of coerced')
p(['P-036', 'P-037', 'P-039'], '4', 'todo')
p(['P-038'], '2', 'todo', 'settings_set exists (dev1); UI in dev2')
p(['P-040'], '1', 'done', 'settings_set -> atomic pretty write, unknown keys kept')
p(['P-041', 'P-046', 'P-047', 'P-048', 'P-049'], '4', 'todo')
p(['P-042', 'P-043', 'P-044'], '2', 'partial', 'portal-core::session parse/sanitize + tests done; commands + UI restore in dev2')
p(['P-045'], '1', 'partial', '`view` done (+ PORTAL_START_VIEW); `termHeight` drag in dev2; WebKit localStorage is a new origin (no migration)')
p(['P-050', 'P-051'], '1', 'tracked', 'see "IPC map" below')
p(['P-052'], '1', 'done', 'Channel<InvokeResponseBody::Raw> -> ArrayBuffer, never strings')
p(['P-053'], '1', 'done', 'portable-pty, no python3')
p(['P-054'], '1', 'done', 'same scrub + TERM/COLORTERM (B-19 broader scrub: open question)')
p(['P-055'], 'G', 'todo', 'portable-pty has ConPTY; Windows scope is an open question')
p(['P-056'], '1', 'partial', 'missing shell -> $SHELL/bin/sh, missing cwd -> home (tested); exec failure fallback not yet')
p(['P-057', 'P-058', 'P-059', 'P-062'], '1', 'done', 'tests in crates/portal-core/tests/pty_sessions.rs')
p(['P-060'], '1', 'done', 'renderer: WebGL (hw GL, visible panes) -> canvas -> DOM, v0.3.9 used DOM')
p(['P-061'], '1', 'partial', 'UTF-8 bytes end to end; CJK width not yet checked in a test')
p(['P-063'], '1', 'partial', 'bash verified (OSC E/C/D/A test); zsh/fish launch code ported + unit-tested, not run (not installed)')
p(['P-064', 'P-065', 'P-066'], '2', 'todo', 'B-03 fix candidate')
p(['P-067'], '4', 'todo')
p(R(70, 75) + R(78, 84), '4', 'todo')
p(['P-076', 'P-077'], '4', 'ported', 'portal-core::safety (fancy-regex); legacy list matches golden 51/51; v0.4 list fixes B-04 + part of B-05')
p(R(85, 95), '4', 'todo')
p(['P-096'], '4', 'todo', '/review /commit-msg /explain /changelog /pr + snippets')
p(['P-097', 'P-098', 'P-099'], '3', 'todo', 'git2 + gh/GitHub API; B-07 refresh on OSC 133 D')
p(['P-100'], '3', 'todo', 'notify watcher')
p(['P-101', 'P-102', 'P-103'], '4', 'todo')
p(['P-104'], 'G', 'todo', 'with glass layout')
p(['P-105'], '2', 'todo')
p(['P-106'], '1', 'partial', 'chat/split/term views + settings.layout stacked|side; drag height dev2')
p(['P-107'], '2', 'todo', 'exactly 2 panes (X-01)')
p(['P-108'], '1', 'done', 'Terminal N monotonic, OSC title 30 chars')
p(['P-109'], '1', 'partial', '7 xterm themes done; app chrome themes with Brad')
p(['P-110'], '1', 'done')
p(R(111, 116), 'G', 'todo', 'Brad (glass/animation)')
p(['P-117'], '1', 'done', 'enforced: ui/scripts/no-blur.mjs fails the build')
p(['P-118'], 'G', 'todo', 'Brad')

# --- C rows (checklist line -> milestone, status, Timmy refs) ----------------
C = {
 6: ('1', 'partial', 'P-106, X-01', 'views done; draggable divider dev2; layout setting added'),
 7: ('1', 'done', 'P-017, P-018, X-09', ''),
 8: ('2', 'todo', 'P-107, X-01', ''),
 9: ('3', 'todo', 'P-100', ''),
 10: ('1', 'done', 'P-002, X-04', ''),
 13: ('1', 'done', 'P-052..P-061, X-08', 'vim/htop not on box; `top` verified'),
 14: ('1', 'partial', 'P-062, P-063', 'bash verified, zsh/fish untested'),
 15: ('2', 'todo', 'P-064..P-066, X-06', ''),
 16: ('2', 'todo', 'P-019, P-028, P-069', ''),
 17: ('2', 'todo', 'P-022, P-023, P-068', ''),
 18: ('3', 'todo', 'P-099', ''),
 19: ('2', 'partial', 'P-042..P-044', 'core parse/sanitize done'),
 22: ('4', 'todo', 'P-089..P-091', ''),
 23: ('4', 'todo', 'P-072..P-075, P-080, X-10', ''),
 24: ('4', 'todo', 'P-015, X-07', ''),
 25: ('4', 'todo', 'P-082, P-083', ''),
 26: ('4', 'todo', 'P-094, P-095, X-05', ''),
 27: ('4', 'todo', 'P-085, P-086', ''),
 28: ('4', 'todo', 'P-092', ''),
 29: ('4', 'todo', 'P-084', ''),
 30: ('4', 'todo', 'P-064, P-067', ''),
 31: ('4', 'todo', 'P-014', ''),
 32: ('4', 'todo', 'P-102', ''),
 35: ('4', 'todo', 'P-096, P-036', ''),
 36: ('3', 'todo', 'P-097, P-098', ''),
 39: ('4', 'todo', 'P-041, P-047..P-049, X-03', ''),
 40: ('1', 'partial', 'P-031..P-040, X-02', 'data dir is `~/.config/Portal Terminal/` (X-02): read in place, no migration needed'),
 41: ('1', 'done', 'P-016', ''),
 42: ('4', 'todo', 'P-003, P-020', 'clipboard in terminal done (dev1); pickers/open-external dev3/dev4'),
 45: ('G', 'partial', 'P-009, P-010', 'deb/rpm/AppImage via tauri bundle; Flatpak manifest to rewrite (GNOME runtime)'),
 46: ('1', 'done', 'P-053', 'portable-pty; no python3 anywhere'),
 49: ('1', 'done', 'P-117, X-11', 'build-time check; WebGL2 glass by Brad'),
 50: ('1', 'done', '', 'bench/results/baseline-2026-12-05.md (typing latency: method pending)'),
}

# --- G rows: rewrite-only requirements ---------------------------------------
G = [
 ('G-01', 'Output batching (4 ms / 256 KiB) + split at OSC 133 boundaries', 'crates/portal-core/src/pty.rs', '1', 'done'),
 ('G-02', 'Ack-based flow control (1 MiB high / 256 KiB low watermark), term_ack', 'pty.rs; ui/src/components/TerminalPane.tsx', '1', 'done'),
 ('G-03', 'Webview reload/navigation kills + reaps all PTYs (fixes B-01)', 'src-tauri/src/main.rs on_page_load', '1', 'done'),
 ('G-04', 'React StrictMode safe mount (deferred spawn, late reply killed)', 'TerminalPane.tsx; ui/src/main.tsx', '1', 'done'),
 ('G-05', 'WebGL only on hardware GL + visible panes, context budget 6, onContextLoss -> canvas', 'ui/src/terminal/xterm.ts', '1', 'done'),
 ('G-06', 'Glass mirror hook: XtermBundle.mirrorTo(canvas2d) / refresh()', 'ui/src/terminal/xterm.ts', '1', 'done'),
 ('G-07', 'settings.layout stacked\\|side + settings.glass auto\\|on\\|off (+ settings_set)', 'portal-core/src/settings.rs; api/types.ts', '1', 'done'),
 ('G-08', 'PORTAL_START_VIEW / PORTAL_RENDERER / PORTAL_DATA_DIR env for QA', 'src-tauri/src/commands.rs; paths.rs', '1', 'done'),
 ('G-09', 'Safety filter fixes: power words only in command position; block curl|sh, git reset --hard, git clean -f, push --force, quoted rm -rf, shred, kill -9 -1', 'portal-core/src/safety.rs', '4', 'ported'),
 ('G-10', 'Liquid Glass: WebGL2, no CSS blur, WebKitGTK, fallback without WebGL2', 'ui/src/glass/ (Brad)', 'G', 'in progress (Brad)'),
 ('G-11', 'Typing-latency probe for the new app (no CDP on WebKitGTK)', 'bench/', '2', 'todo'),
]

IPC = [  # v0.3.9 channel -> v0.4 command/event, milestone, status
 ('settings:get', 'settings_get', '1', 'done'), ('settings:set', 'settings_set', '1', 'done'),
 ('defaults:get', 'defaults_get', '2', 'todo'),
 ('term:create', 'term_create (+ onData/onEvent channels)', '1', 'done'), ('term:write', 'term_write / term_write_binary', '1', 'done'),
 ('term:resize', 'term_resize', '1', 'done'), ('term:kill', 'term_kill', '1', 'done'), ('(new)', 'term_ack, term_list, app_info, ui_set_zoom', '1', 'done'),
 ('session:get / session:set', 'session_get / session_set', '2', 'todo'),
 ('clipboard:read / clipboard:write', 'navigator.clipboard (plugin if needed)', '2', 'partial'),
 ('open:external', 'opener plugin', '4', 'todo'),
 ('files:list / files:read / file:readText', 'files_list / files_read / file_read_text', '3', 'todo'),
 ('git:status / git:diff / git:pr', 'git_status / git_diff / git_pr', '3', 'todo'),
 ('chat:pickCwd / chat:pickDir', 'dialog plugin', '3', 'todo'),
 ('chats:list/new/get/delete/rename/markdown/export', 'chats_*', '4', 'todo'),
 ('chat:send / chat:stop / tool:decide / auto:get / auto:set', 'chat_send / chat_stop / tool_decide / auto_get / auto_set', '4', 'todo'),
 ('ollama:status/pull/models/delete, models:agents', 'ollama_* / models_agents', '4', 'todo'),
 ('events stream, message, approval, running, done, error, chat-updated, auto, context, fallback', 'Channel<ChatEvent> per turn + app events', '4', 'todo'),
 ('events ollama:pull-progress', 'Channel<PullProgress>', '4', 'todo'),
 ('events term-data / term-exit / term-osc', 'onData (raw bytes) / onEvent {type:exit|osc}', '1', 'done'),
]

BUGS = [  # Timmy BUGS.md id -> decision
 ('B-01', 'fixed (dev1): on_page_load reaps PTYs'), ('B-02', 'fixed in docs: README uses the real path'),
 ('B-03', 'fix in dev2 (blocks rail)'), ('B-04', 'fixed in portal-core::safety (dev4 wiring)'),
 ('B-05', 'partly fixed (curl|sh, git reset/clean/push -f, quoted rm, shred, kill -9 -1); eval/base64 remain: approval is the control'),
 ('B-06', 'fixed: fancy-regex'), ('B-07', 'fix in dev3 (refresh on OSC 133 D)'), ('B-08', 'fix with Brad (label by platform)'),
 ('B-09', 'open question (single instance)'), ('B-10', 'partly fixed: Ctrl+Shift+T + zoom app-wide; W pending Sam'),
 ('B-11', 'dev2: web-links addon'), ('B-12', 'dev2: upper clamps + error to UI'), ('B-13', 'Brad (layout)'),
 ('B-14', 'dev4: one offline message per host type'), ('B-15', 'open question (Windows scope)'),
 ('B-16', 'fixed: no --no-sandbox, no forced swiftshader'), ('B-17', 'v0.4.0: install.sh copies'),
 ('B-18', 'dev4: single write'), ('B-19', 'open question: scrub more env (tokens) or keep v0.3.9 behavior'),
]

def timmy_rows():
    rows = {}
    for l in open(TIMMY):
        m = re.match(r'\| ?(P-\d+) ?\| (.*?) \| (.*?) \|', l)
        if m:
            feat = re.split(r'[;(]', m.group(2))[0].strip().replace('|', '\\|')
            if len(feat) > 90: feat = feat[:87].rstrip() + '...'
            rows[m.group(1)] = (feat, m.group(3).strip()[:60].replace('|', '\\|'))
    return rows

def check_rows():
    out = {}
    for n, l in enumerate(open(CHECK), 1):
        if l.startswith('- [ ]'): out[n] = l[6:].strip().replace('|', '\\|')
    return out

def main():
    tr, cr = timmy_rows(), check_rows()
    missing = [k for k in tr if k not in P]; assert not missing, missing
    unmapped = [n for n in cr if n not in C]; assert not unmapped, unmapped
    cnt = collections.Counter(); st = collections.Counter()
    pr = print
    pr('# PARITY.md: v0.3.9 -> v0.4 tracker (Greg)\n')
    pr('Generated by `tools/gen_parity.py`. This file **does not repeat** the feature detail, source evidence or test steps:')
    pr('- **C-nn** = line nn of the teammate checklist `/workspace/portal-terminal-notes/PARITY_CHECKLIST.md`.')
    pr('- **P-nnn / X-nn** = Timmy\'s fine-grained items and corrections in `/workspace/portal-qa/PARITY.md` (source file:line + how to test are there).')
    pr('- **G-nn** = rewrite-only requirements (no v0.3.9 equivalent).\n')
    pr('Milestones: **dev1** core terminal · **dev2** terminal features · **dev3** project tools · **dev4** AI · **v0.4.0** glass + packaging.')
    pr('Status: done · partial · ported (code in portal-core, not wired to UI yet) · tracked · todo.\n')
    pr('Corrections adopted from Timmy (X-01..X-11): all eleven. Notably X-02: the data dir is `~/.config/Portal Terminal/` (space, capitals), not `~/.config/portal-terminal/`; v0.4 reads/writes it in place (`portal-core::paths`, override `PORTAL_DATA_DIR`). X-04: zoom had to be built (done).\n')
    pr('## Summary\n')
    rows_c = [(f'C-{n:02d}', cr[n], M[C[n][0]], C[n][1], C[n][2], C[n][3]) for n in sorted(cr)]
    rows_p = [(k, tr[k][0], P[k][0], P[k][1], tr[k][1], P[k][2]) for k in sorted(tr)]
    rows_g = [(g[0], g[1], M[g[3]], g[4], g[2], '') for g in G]
    allr = rows_p + rows_g  # C rows are an index over P rows: counted separately
    for r in allr: cnt[r[2]] += 1; st[(r[2], r[3].split(' ')[0])] += 1
    pr('Counted over P + G rows (C rows are an index over P rows). IPC map and bug decisions below are additional.\n')
    pr('| Milestone | Items | done | partial | ported/tracked | todo/other |'); pr('|---|---|---|---|---|---|')
    for ms in ['dev1', 'dev2', 'dev3', 'dev4', 'v0.4.0']:
        d, pa = st[(ms, 'done')], st[(ms, 'partial')]; po = st[(ms, 'ported')] + st[(ms, 'tracked')]
        pr(f'| {ms} | {cnt[ms]} | {d} | {pa} | {po} | {cnt[ms] - d - pa - po} |')
    pr(f'| **total** | **{sum(cnt.values())}** | | | | |\n')
    cc = collections.Counter(M[C[n][0]] for n in cr)
    pr('Checklist lines by milestone: ' + ', '.join(f'{k} {cc[k]}' for k in ['dev1', 'dev2', 'dev3', 'dev4', 'v0.4.0']) + f' (total {len(cr)}).\n')
    pr('## C: teammate checklist index\n'); pr('| ID | Checklist item | Milestone | Status | Timmy refs | v0.4 note |'); pr('|---|---|---|---|---|---|')
    for r in rows_c: pr('| ' + ' | '.join(r) + ' |')
    pr('\n## P: Timmy\'s items (source file:line copied for convenience; full text + test method in his file)\n')
    pr('| ID | Feature (short) | Milestone | Status | v0.3.9 source | v0.4 note |'); pr('|---|---|---|---|---|---|')
    for r in rows_p: pr(f'| {r[0]} | {r[1]} | {r[2]} | {r[3]} | {r[4]} | {r[5]} |')
    pr('\n## G: rewrite-only requirements\n'); pr('| ID | Requirement | Milestone | Status | Where |'); pr('|---|---|---|---|---|')
    for g in G: pr(f'| {g[0]} | {g[1]} | {M[g[3]]} | {g[4]} | {g[2]} |')
    pr('\n## IPC map (v0.3.9 preload channel -> v0.4 Tauri command/channel; full list in P-050/P-051)\n')
    pr('| v0.3.9 | v0.4 | Milestone | Status |'); pr('|---|---|---|---|')
    for a, b, ms, s in IPC: pr(f'| {a} | {b} | {M[ms]} | {s} |')
    pr('\n## Decisions on Timmy\'s BUGS.md\n'); pr('| Bug | Decision |'); pr('|---|---|')
    for b, d in BUGS: pr(f'| {b} | {d} |')
    pr('\nEasy-to-miss items explicitly tracked: bash/zsh/fish integration (C-14, P-063), tab-restore fallbacks (C-19, P-043), remote-Ollama error text (C-27, P-086, B-14), model fallback chain (C-28, P-092), slash commands /review /commit-msg /explain /changelog /pr (C-35, P-096), Python 3 removal (C-46, P-053), zoom (C-10, P-002), reload leak (B-01, G-03), safety filter regex engine (P-077, B-06).')

main()
