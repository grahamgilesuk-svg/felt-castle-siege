#!/bin/sh
# Builds the DEVELOPMENT copies with the Feedback Kit. Never copy them to index.html or
# felt_castle_siege.html: those are the public game and must not contain the kit.
#   dev/felt_castle_siege_dev.html  the game + kit core + platforms + the game's own connection
#   dev/test-app/test_app_dev.html  an ordinary test app + the SAME kit core + platforms + page connection
set -e
cd "$(dirname "$0")/.."
K=dev/feedback-kit
kit() { # $1 = output file, $2 = connection file
  printf '<script id="feedback-kit-privacy">\n' >> "$1"; cat $K/privacy.js >> "$1"
  printf '</script>\n<script id="feedback-kit-core">\n' >> "$1"; cat $K/core.js >> "$1"
  printf '</script>\n<script id="feedback-kit-revlog">\n' >> "$1"; cat $K/revlog.js >> "$1"
  printf '</script>\n<script id="feedback-kit-store-revlog">\n' >> "$1"; cat $K/store-revlog.js >> "$1"
  printf '</script>\n<script id="feedback-kit-platform-claude">\n' >> "$1"; cat $K/platform-claude.js >> "$1"
  printf '</script>\n<script id="feedback-kit-platform-browser">\n' >> "$1"; cat $K/platform-browser.js >> "$1"
  printf '</script>\n<script id="feedback-kit-connection">\n' >> "$1"; cat "$2" >> "$1"
  printf '</script>\n' >> "$1"
}
# Game
out=dev/felt_castle_siege_dev.html
sed 's#</title>#</title>\n<meta name="claude:search" content="A development test copy of Felt Castle Siege, a felt-textured catapult physics game, with a pink feedback button. Pressing it pauses the game, captures the scene, and lets you draw on it, write a note and talk to Claude about the moment.">#' src/head.html > "$out"
printf '<script id="planck-physics">\n' >> "$out"; cat src/planck.min.js >> "$out"; printf '\n</script>\n' >> "$out"
printf '<script id="felt-siege-core">\n' >> "$out"; cat src/core.js >> "$out"
printf '</script>\n<script id="felt-siege-ui">\n' >> "$out"; cat src/ui.js >> "$out"
printf '</script>\n<script id="feedback-kit-settings">\nwindow.FeedbackKitSettings = { developmentFlag: true, appName: "Felt Castle Siege", appId: "felt-castle-siege", allowWithoutIdentityCheck: true, developerAIName: "Claude", appVersion: "%s-dev" };\n</script>\n' "$(grep -o "VERSION = '[^']*'" src/core.js | head -1 | cut -d"'" -f2)" >> "$out"
kit "$out" dev/felt_castle_siege_connection.js
cat src/tail.html >> "$out"
echo "Built $out"
# Ordinary test app
out=dev/test-app/test_app_dev.html
sed '/<\/body>/,$d' dev/test-app/app.html > "$out"
printf '<!-- html2canvas 1.4.1, MIT licence: see dev/feedback-kit/vendor/html2canvas-LICENSE.txt -->\n<script id="html2canvas">\n' >> "$out"; cat $K/vendor/html2canvas.min.js >> "$out"
printf '\n</script>\n<script id="feedback-kit-settings">\nwindow.FeedbackKitSettings = { developmentFlag: true, appName: "Reading list", appId: "reading-list-test", allowWithoutIdentityCheck: true, developerAIName: "Claude", appVersion: "1.0-dev" };\n</script>\n' >> "$out"
kit "$out" $K/host-page.js
printf '</body>\n</html>\n' >> "$out"
echo "Built $out"
# Sensitive test app: made-up private details, used for the "Private details kept out" test (FIT-011)
out=dev/test-app/test_app_sensitive_dev.html
sed '/<\/body>/,$d' dev/test-app/sensitive.html > "$out"
printf '<!-- html2canvas 1.4.1, MIT licence: see dev/feedback-kit/vendor/html2canvas-LICENSE.txt -->\n<script id="html2canvas">\n' >> "$out"; cat $K/vendor/html2canvas.min.js >> "$out"
cat >> "$out" <<'SETTINGS'

</script>
<script id="feedback-kit-settings">
window.FeedbackKitSettings = (function () {
  var q = location.search, s = { developmentFlag: true, appName: "Care record test", appId: "care-record-test", allowWithoutIdentityCheck: true,
    developerAIName: "Claude", appVersion: "1.0-dev", sensitive: !/plain=1/.test(q), screenNameSelector: "h1",
    privacy: { screens: ["Care record"], safeAreas: ["header", "h1.fixed", ".label"],
      safeState: { visits: "number", screen: { oneOf: ["record", "visit"] } },
      safeErrors: ["Could not load the list"], privateWords: ["Ann Example"], privatePatterns: [] } };
  if (/nosurvey=1/.test(q)) s.privacy.screens = [];          // test only: privacy settings missing (PRV-004)
  if (/badtype=1/.test(q)) s.privacy.safeState.visits = "text";   // test only: an unsafe state type (PRV-038)
  return s;
})();
</script>
SETTINGS
kit "$out" $K/host-page.js
printf '</body>\n</html>\n' >> "$out"
echo "Built $out"
