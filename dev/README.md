# Feedback Kit test builds (development only)

This folder holds test builds of the Feedback Kit, to prove it works before its specification is finished. It lives on the `feedback-kit-test` branch only. GitHub Pages publishes `main`, so none of this reaches the public game.

## The kit (`feedback-kit/`): the same files in every app

- `core.js` — the button, panel, drawing, note, saving, history, chat box, export and owner check. Knows nothing about any particular app or platform.
- `platform-claude.js` — used when the app runs as a Claude page: notes in the page's owner-only store, pictures stored separately, Claude's owner check and downloads, and the chat box asking Claude.
- `platform-browser.js` — works in any browser, anywhere: notes kept in this browser, exports as ordinary files that can be given to any AI. No chat box.
- `host-page.js` — the connection for ordinary apps: picture by rebuilding the page with html2canvas, an optional state report, no pausing.
- `vendor/html2canvas.min.js` — html2canvas 1.4.1 (MIT licence, notice in `vendor/html2canvas-LICENSE.txt`).

The kit picks the first platform available (Claude, then the plain browser) and shows the button only to the owner.

## Each app's own connection

- `felt_castle_siege_connection.js` — this game's connection: pause, game picture, shots recorded for exact replay, and the facts and the `simulate_ahead` tool for the chat box.
- An ordinary app needs no connection file: `host-page.js` is used, and the app may add `window.FeedbackKitStateReport` (see `test-app/app.html`).

## Builds and tests

```bash
sh dev/build_dev.sh                       # builds dev/felt_castle_siege_dev.html and dev/test-app/test_app_dev.html
CHROMIUM_PATH=/path/to/chromium node dev/kit_browser_test.cjs      # game, plain browser
CHROMIUM_PATH=/path/to/chromium node dev/kit_claude_store_test.cjs # game, stand-in Claude page
CHROMIUM_PATH=/path/to/chromium node dev/kit_test_app_test.cjs     # ordinary app, both platforms
node dev/replay_notes.cjs "Felt Castle Siege notes YYYY-MM-DD.json" # exact replay of exported game notes
```

Never copy a dev build to `index.html` or `felt_castle_siege.html`. No personal name or details anywhere in the kit: the person using it is "the owner".
