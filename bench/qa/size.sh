#!/usr/bin/env bash
# Install/bundle size report. usage: size.sh <path> [<path> ...]   (e.g. app dir, AppImage, deb, extracted .app, Tauri binary)
for p in "$@"; do
  if [ -d "$p" ]; then printf '%8s MB  %s (dir)\n' "$(du -sm "$p" | cut -f1)" "$p"
  else printf '%8s MB  %s (file)\n' "$(awk -v s="$(stat -c %s "$p")" 'BEGIN{printf "%.1f", s/1048576}')" "$p"; fi
done
