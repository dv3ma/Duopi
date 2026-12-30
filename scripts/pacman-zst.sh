#!/bin/bash
# electron-builder (fpm) собирает Arch-пакет сжатым в xz, а стандарт Arch — zst.
# Пережимаем дистрибутив в .pkg.tar.zst, чтобы ставился обычным
#   pacman -U duopi-<версия>-<арх>.pkg.tar.zst
set -euo pipefail
cd "$(dirname "$0")/../dist"

shopt -s nullglob
for f in *.pacman; do
  base="${f%.pacman}"
  out="${base}-$(uname -m).pkg.tar.zst"
  xz -dc "$f" | zstd -q -19 -T0 -o "$out.tmp"
  mv "$out.tmp" "$out"
  rm -f "$f"
  echo "[pacman-zst] dist/$out ($(du -h "$out" | cut -f1))"
done
