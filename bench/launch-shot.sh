#!/usr/bin/env bash
# Launch the Tauri build on its own Xvfb display, drive it with xdotool and
# save screenshots. Kills only the processes it started.
# usage: bench/launch-shot.sh [binary] [outdir]
# Build first:  npm run build:ui && cargo build -p portal-terminal --features custom-protocol
set -u
BIN="${1:-$(cd "$(dirname "$0")/.." && pwd)/target/release/portal-terminal}"
OUT="${2:-/workspace/portal-terminal-shots}"
DISP="${PORTAL_DISPLAY:-:134}"   # :97 is Timmy's bench display
mkdir -p "$OUT"
Xvfb "$DISP" -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 &
XPID=$!
sleep 1
# NOTE: do not set LIBGL_ALWAYS_SOFTWARE=1 here: WebKitGTK then paints nothing under Xvfb.
export DISPLAY="$DISP" WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11
PORTAL_START_VIEW="${PORTAL_START_VIEW:-term}" "$BIN" > "$OUT/app-stdout.log" 2>&1 &
APID=$!
cleanup() { kill "$APID" 2>/dev/null; sleep 0.5; kill -9 "$APID" 2>/dev/null; kill "$XPID" 2>/dev/null; }
trap cleanup EXIT
# Capture the app window only (no WM on Xvfb: the 1180x760 window sits at 0,0
# and the rest of the 1280x800 root is black, the "black strip" in old shots).
shot() {
  eval "$(xdotool getwindowgeometry --shell "$WID")"
  ffmpeg -loglevel error -y -f x11grab -video_size "${WIDTH}x${HEIGHT}" -i "$DISP+$X,$Y" -frames:v 1 "$OUT/$1.png"; echo "shot $1 ${WIDTH}x${HEIGHT}"
}
for i in $(seq 1 80); do
  WID=$(xdotool search --name "Portal Terminal" 2>/dev/null | head -1)
  [ -n "$WID" ] && break
  sleep 0.25
done
[ -z "${WID:-}" ] && { echo "no window"; exit 1; }
sleep 3
shot 01-startup
xdotool mousemove 400 300 click 1; sleep 0.3
xdotool type --delay 15 'echo "hello from $SHELL in a Rust PTY"; ls --color=auto /usr; false'; xdotool key Return; sleep 1.2
shot 02-typed-command
xdotool key ctrl+shift+t; sleep 1.5
xdotool type --delay 15 'printf "\033[1;35mtab two\033[0m %s cols x %s rows\n" $(tput cols) $(tput lines)'; xdotool key Return; sleep 1.2
shot 03-second-tab
xdotool type --delay 15 'top -d 1'; xdotool key Return; sleep 2.0
shot 04-top-fullscreen
xdotool type q; sleep 0.5
xdotool key ctrl+grave; sleep 1.0
shot 05-chat-view   # Ctrl+` from Terminal view -> Chat (v0.3.9 toggle: chat <-> split)
xdotool key ctrl+grave; sleep 1.0
shot 06-split-view
xdotool key ctrl+equal; sleep 0.3; xdotool key ctrl+equal; sleep 0.8
shot 07-zoomed-in
xdotool key ctrl+0; sleep 0.5
xdotool windowsize "$WID" 1280 800; sleep 1.0
shot 10-resized-1280x800   # webview fills the whole window after a resize
ps -o pid,rss,cmd --ppid "$APID" --pid "$APID"
