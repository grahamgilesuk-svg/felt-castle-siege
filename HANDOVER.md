# HANDOVER — Felt Castle Siege: Blocks Edition

*Everything a new developer (human or AI) needs to continue this project.*

## What this is

A complete, offline, single-file HTML physics puzzle game, live at:
**https://grahamgilesuk-svg.github.io/felt-castle-siege/**

- 3 levels, 3 boulders per attempt, arcade translational physics (no rotation/toppling)
- Win by destroying the crown block or displacing it 42px
- Textured felt art (all canvas-drawn, no image assets), flight camera, tap-to-continue, drag-anywhere aiming, synthesized audio
- Zero dependencies: no frameworks, no network calls, no build step

This game is **feature-complete and live**. It now serves as the design prototype for a planned native iOS sequel (see `NOISE_COMPLAINT_DESIGN.md`).

## Repository layout

| Path | What it is |
|---|---|
| `index.html` | THE game — byte-copy of `felt_castle_siege.html`, served by GitHub Pages at the URL above |
| `felt_castle_siege.html` | The deliverable file (identical to index.html) |
| `src/head.html` | Page head: CSS, HUD markup, dialog markup (everything before the scripts) |
| `src/core.js` | DOM-free physics/round engine → `globalThis.FeltSiegeCore` |
| `src/ui.js` | Rendering, input, HUD, audio, camera, dialogs (consumes FeltSiegeCore) |
| `src/tail.html` | `</body></html>` |
| `core_tests.cjs` | 27 headless physics/round checks (pure Node, no browser) |
| `ui_tests.cjs` | 10 simulated-UI checks (DOM/canvas/rAF fakes, pure Node) |
| `browser_tests.cjs` | 9 real-Chromium checks (needs playwright + headless Chromium) |
| `felt_castle_siege_review_and_spec.md` | Original v2.0 spec and review findings (partially outdated — dialogs/camera evolved since) |
| `NOISE_COMPLAINT_DESIGN.md` | Design bible for the next game (iOS/Swift) — the forward-looking document |
| `screenshot-*.png` | Verified captures: desktop, win state, round-over prompt, camera zoom-out (incl. level 3) |

## Building the deliverable from source

The single file is assembled by concatenation (this exact command reproduces the shipped file byte-identically):

```bash
cat src/head.html > felt_castle_siege.html
printf '<script id="felt-siege-core">\n' >> felt_castle_siege.html
cat src/core.js >> felt_castle_siege.html
printf '</script>\n<script id="felt-siege-ui">\n' >> felt_castle_siege.html
cat src/ui.js >> felt_castle_siege.html
printf '</script>\n' >> felt_castle_siege.html
cat src/tail.html >> felt_castle_siege.html
```

**Always edit `src/*`, then reassemble — never edit the assembled HTML.**

## Running the tests

`core_tests.cjs` and `ui_tests.cjs` need only Node 18+:

```bash
node core_tests.cjs   # 27 checks
node ui_tests.cjs     # 10 checks
```

`browser_tests.cjs` needs playwright-core and a Chromium binary:

```bash
npm install playwright-core   # in a scratch dir
# point CHROMIUM_PATH at any Chromium; symlink or copy the game HTML next to the script
CHROMIUM_PATH=/path/to/chromium node browser_tests.cjs   # 9 checks
```

Run all three before any commit. Capture exit codes directly (`node x.cjs > out 2>&1; echo $?`) — never `| tail -1`, which masks failures.

## Architecture

Two embedded scripts in one HTML file, identified by `id="felt-siege-core"` and `id="felt-siege-ui"` (the test suites extract them by these ids — do not rename).

**Core (`src/core.js`)** is DOM-free and deterministic:
- `SiegeWorld`: step(dt), launch(pull), drag.begin/move/end/cancel, reset(level), snapshot(), drain() event queue
- Fixed-step physics (1/120s, 8 solver iterations), circle-vs-box contacts
- Round resolution: shot ends when the boulder is gone, slow (< restSpeed 20), on timeout (12s), or all targets/crown conditions met
- Events emitted: `launch, hit, destroy, explode, ready, win, lose, reset`

**UI (`src/ui.js`)** owns everything visible:
- Canvas renders in world coordinates (1100×620, groundY 520); CSS scales the canvas to fit
- `updateCamera()` — flight camera follows the boulder with velocity lead, zooms 1.0→0.5 min, eases back after the shot
- Backdrop is a pre-rendered offscreen canvas covering the extended area (EXT: x −340..2130, y −470..810) so the zoomed-out view has no seams
- Delayed result dialogs (`ui.pendingResult`), round-over state (`ui.roundOver`, tap-anywhere restart), auto-pause/resume on visibility/blur
- Deterministic decoration via seeded RNG (`hashSeed(body.id)`) — keep it deterministic; tests depend on reproducibility

## Test contract strings that must not change

Status `'Ready to aim.'`, result title `'Castle taken!'`, `'Round over'` status prefix after closing the dialog, save-status text containing `'unavailable'`, and the element IDs: `shot-count, score-value, best-value, status-text, save-status, angle-slider, power-slider, launch-btn, level-select, reset-btn, pause-btn, sound-btn, inspector-toggle, inspector-panel, inspector-body, inspector-components, hitbox-toggle, result-dialog, result-title, result-detail, result-next, result-replay, result-close`.

## Deployment (GitHub Pages)

Pages serves from the **`main` branch, root directory**. To ship a change:

1. Edit `src/*`, reassemble `felt_castle_siege.html`
2. Copy it to **BOTH** `felt_castle_siege.html` **and** `index.html` (Pages serves index.html — missing this once shipped a stale site)
3. Run all three test suites; verify exit codes
4. Commit, push to `main`
5. Wait ~60s, then verify: fetch the live URL and byte-compare against the local file

Note: the repo's *default branch* is `vibe/felt-castle-siege-v2-3dd1af` (cosmetic — Pages tracks `main`). Changing the default is a repo Settings action.

## Hard-won lessons (do not regress)

- A boulder resting **on** the castle must still resolve the round (quiet-time is speed-based, not grounded-based)
- The result dialog must not interrupt destruction — it is delayed (1.8s win / 1.0s lose)
- Terminal states need an explicit on-canvas continuation affordance ("Round over — tap to play again"); never leave a disabled game with no visible next step
- Auto-pause on blur/visibility-loss with auto-resume on return; window-level pointerup fallback for iOS pointer capture quirks
- The flight camera must lead the boulder's velocity and hard-snap if it falls >40px out of frame — pure lerp loses long 45° shots

## Forward-looking

`NOISE_COMPLAINT_DESIGN.md` is the design bible for the sequel: native iOS (Swift + SpriteKit), "stop the music" concept, three characters (Grandma / Mad Cat Lady / Cook), instruments-as-physics-rules, full structural framework and build order. This HTML game is its proof-of-concept.
