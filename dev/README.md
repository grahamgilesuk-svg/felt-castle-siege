# Feedback Kit test build (development only)

This folder holds a test build of Felt Castle Siege with the Feedback Kit added, to prove the kit works on a real game before the kit's specification is finished. It lives on the `feedback-kit-test` branch only. GitHub Pages publishes `main`, so none of this reaches the public game.

- `feedback_kit.js` — the kit (test probe 0.1): pink button, pauses the game, captures the game picture, drawing, note, Problem or New idea, saved notes, export and copy.
- `build_dev.sh` — builds `felt_castle_siege_dev.html` from `src/` plus the kit. Never copy its output to `index.html` or `felt_castle_siege.html`.
- `replay_notes.cjs` — replays each exported game note against `src/core.js` and reports the replay level (Exact, Equivalent or Diagnostic only).
- `kit_browser_test.cjs` — end-to-end check in Chromium, including a check that the public files contain no kit.

Build and test:

```bash
sh dev/build_dev.sh
CHROMIUM_PATH=/path/to/chromium node dev/kit_browser_test.cjs
node dev/replay_notes.cjs "Felt Castle Siege notes YYYY-MM-DD.json"
```

Known limits of this probe: notes are kept in the browser on the device (no shared store, no owner check); the picture is the game canvas only, without the score panel and buttons; export is one JSON file, not a ZIP; no privacy rules (the game holds no private details).
