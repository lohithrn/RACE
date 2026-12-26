#!/usr/bin/env bash
set -euo pipefail

if [ -n "${R2_BUCKET:-}" ] && [ -n "${R2_ENDPOINT:-}" ] && [ -n "${R2_ACCESS_KEY_ID:-}" ] && [ -n "${R2_SECRET_ACCESS_KEY:-}" ]; then
  mkdir -p /home/dev/shared /home/dev/.cache/rclone
  echo "Mounting Cloudflare R2 bucket '${R2_BUCKET}' at /home/dev/shared..."
  exec rclone mount "r2:${R2_BUCKET}" /home/dev/shared \
    --config /home/dev/.config/rclone/rclone.conf \
    --vfs-cache-mode full \
    --vfs-cache-max-size "${R2_CACHE_MAX_SIZE:-10G}" \
    --cache-dir /home/dev/.cache/rclone \
    --dir-cache-time 30s \
    --allow-other
else
  echo "R2 mount skipped (set R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY in .env to enable). /home/dev/shared stays local."
  exit 0
fi
