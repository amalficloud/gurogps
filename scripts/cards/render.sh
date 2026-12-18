#!/bin/bash
# Renders scripts/cards/card.html into public/products/<id>.png using Google Chrome (headless).
set -e
cd "$(dirname "$0")/../.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
mkdir -p public/products
for id in vehicle personal child-card dog cattle magnetic ais140; do
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size=1080,1080 --virtual-time-budget=1000 \
    --screenshot="public/products/$id.png" "file://$PWD/scripts/cards/card.html?id=$id" 2>/dev/null
  echo "✔ public/products/$id.png"
done
