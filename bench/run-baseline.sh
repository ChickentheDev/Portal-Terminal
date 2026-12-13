#!/usr/bin/env bash
# Re-run the dev1 perf baseline. Light by default; GUI runs use their own Xvfb displays
# (:131 bench.py, :133 startup) and never touch Timmy's (:97) or his processes.
# usage: bench/run-baseline.sh [runs]
set -eu
cd "$(dirname "$0")/.."
RUNS="${1:-5}"
BIN="$PWD/target/release/portal-terminal"
if pgrep -f "bench.py --adapter electron|electron_renderer_bench" >/dev/null; then
  echo "Timmy's Electron bench is running; try later." >&2; exit 1
fi
[ -x "$BIN" ] || { npm run build:ui && cargo build --release -p portal-terminal --features custom-protocol; }
cargo build --release -p portal-core --example pty_throughput
STAMP=$(date +%Y%m%d-%H%M)
mkdir -p bench/results /tmp/pt-bench
[ -f /tmp/pt-bench/big50.txt ] || head -c 37500000 /dev/urandom | base64 -w 100 | head -c 50000000 > /tmp/pt-bench/big50.txt
for w in 'yes | head -n 2000000' 'seq 1 2000000' 'cat /tmp/pt-bench/big50.txt'; do
  ./target/release/examples/pty_throughput "$w" "$RUNS"
  python3 bench/bridge_throughput.py "$w" "$RUNS"
done | tee "bench/results/headless-throughput-$STAMP.jsonl"
python3 bench/startup_prompt.py "$BIN" "$RUNS" 133 | tee "bench/results/startup-prompt-$STAMP.txt"
(cd bench/qa && PORTAL_START_VIEW=chat WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11 \
  python3 bench.py --adapter generic --cmd "$BIN" --ready-sleep 1.0 --runs "$RUNS" --display 131 --tag dev1)
ls -la target/release/bundle/*/*.{deb,rpm,AppImage} 2>/dev/null || echo "bundles: run npx tauri build --bundles deb,rpm,appimage"
