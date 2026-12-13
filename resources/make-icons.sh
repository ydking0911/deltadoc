#!/usr/bin/env bash
# 로고 SVG에서 앱 아이콘 파일을 만든다. 로고를 바꾸면 다시 돌린다 (macOS: rsvg-convert, ImageMagick, iconutil 필요)
#   resources/logo.svg  로고 (투명 바탕). README, 화면 위쪽 줄, 웹 데모 탭 아이콘(demo/public/favicon.svg)
#   resources/icon.svg  앱 아이콘 (흰 둥근 사각형 위 로고) → icon.png(창·Dock), icon.icns(macOS), icon.ico(Windows)
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
rsvg-convert -w 1024 -h 1024 icon.svg -o icon.png
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  rsvg-convert -w $s -h $s icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}.png"
  rsvg-convert -w $((s * 2)) -h $((s * 2)) icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$tmp/icon.iconset" -o icon.icns
for s in 16 24 32 48 64 128 256; do rsvg-convert -w $s -h $s icon.svg -o "$tmp/ico-$s.png"; done
magick "$tmp"/ico-{16,24,32,48,64,128,256}.png icon.ico
cp logo.svg ../demo/public/favicon.svg
