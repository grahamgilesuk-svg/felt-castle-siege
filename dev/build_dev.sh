#!/bin/sh
# Builds the DEVELOPMENT copy with the Feedback Kit. Never copy the result to index.html
# or felt_castle_siege.html: those are the public game and must not contain the kit.
set -e
cd "$(dirname "$0")/.."
out=dev/felt_castle_siege_dev.html
sed 's#</title>#</title>\n<meta name="claude:search" content="A development test copy of Felt Castle Siege, a felt-textured catapult physics game, with a pink feedback button. Pressing it pauses the game, captures the scene, and lets you draw on it and write a note about a problem or idea.">#' src/head.html > "$out"
printf '<script id="felt-siege-core">\n' >> "$out"
cat src/core.js >> "$out"
printf '</script>\n<script id="felt-siege-ui">\n' >> "$out"
cat src/ui.js >> "$out"
printf '</script>\n<script id="feedback-kit-settings">\nwindow.FeedbackKitSettings = { developmentFlag: true, appName: "Felt Castle Siege", appId: "felt-castle-siege", buttonHost: ".stage", appVersion: "%s-dev" };\n</script>\n<script id="feedback-kit">\n' "$(grep -o "VERSION = '[^']*'" src/core.js | head -1 | cut -d"'" -f2)" >> "$out"
cat dev/feedback_kit.js >> "$out"
printf '</script>\n' >> "$out"
cat src/tail.html >> "$out"
echo "Built $out"
