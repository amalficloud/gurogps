#!/bin/bash
# Turns the logo SVGs into PNGs (transparent background, high resolution) with Google Chrome.
set -e
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
render() { # file scale
  local w h
  w=$(sed -E 's/.*viewBox="0 0 ([0-9.]+) ([0-9.]+)".*/\1/;q' "$1"); h=$(sed -E 's/.*viewBox="0 0 ([0-9.]+) ([0-9.]+)".*/\2/;q' "$1")
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --force-device-scale-factor="$2" --window-size="${w%.*},${h%.*}" \
    --screenshot="${1%.svg}.png" "file://$PWD/$1" 2>/dev/null
  echo "✔ ${1%.svg}.png"
}
render logo-horizontal.svg 4
render logo-horizontal-white.svg 4
render logo-stacked.svg 4
render logo-stacked-white.svg 4
render logo-mark.svg 8
render whatsapp-profile.svg 1
