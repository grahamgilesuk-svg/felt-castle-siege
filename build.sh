#!/bin/sh
# Rebuilds the single-file game from src/ and keeps index.html identical to it.
set -e
cd "$(dirname "$0")"
out=felt_castle_siege.html
cat src/head.html > $out
printf '<script id="planck-physics">\n' >> $out
cat src/planck.min.js >> $out
printf '\n</script>\n<script id="felt-siege-core">\n' >> $out
cat src/core.js >> $out
printf '</script>\n<script id="felt-siege-ui">\n' >> $out
cat src/ui.js >> $out
printf '</script>\n' >> $out
cat src/tail.html >> $out
cp $out index.html
