# HANDOVER — Felt Castle Siege: Blocks Edition

*Everything a new developer (human or AI) needs to continue this project.*

## What this is

A complete, offline, single-file HTML physics puzzle game, live at:
**https://grahamgilesuk-svg.github.io/felt-castle-siege/**

- 3 levels, 3 boulders per attempt, real rigid-body physics (Planck.js, a Box2D version): blocks tip, topple, spin and fall
- Materials behave differently: glass shatters at a touch, wood is shoved, damaged and breaks after a hit or two, stone is heavy and shrugs off damage
- Win by destroying the crown block or displacing it 42px
- Textured felt art (all canvas-drawn, no image assets), flight camera, tap-to-continue, drag-anywhere aiming, synthesized audio
- One dependency, inlined: Planck.js 1.5.1 (MIT licence, `src/planck.min.js`, licence text in `src/PLANCK_LICENSE.txt`). No network calls; works offline as one file

This game is **feature-complete and live**. It now serves as the design prototype for a planned native iOS sequel (see `NOISE_COMPLAINT_DESIGN.md`).

## Repository layout

| Path | What it is |
|---|---|
| `index.html` | THE game — byte-copy of `felt_castle_siege.html`, served by GitHub Pages at the URL above |
| `felt_castle_siege.html` | The deliverable file (identical to index.html) |
| `src/head.html` | Page head: CSS, HUD markup, dialog markup (everything before the scripts) |
| `src/planck.min.js` | Planck.js 1.5.1 physics engine (MIT), inlined unchanged except the source-map line |
| `src/core.js` | DOM-free round engine built on Planck.js → `globalThis.FeltSiegeCore` |
| `src/ui.js` | Rendering, input, HUD, audio, camera, dialogs (consumes FeltSiegeCore) |
| `src/tail.html` | `</body></html>` |
| `core_tests.cjs` | 35 headless physics/round checks (pure Node, no browser) |
| `ui_tests.cjs` | 13 simulated-UI checks (DOM/canvas/rAF fakes, pure Node) |
| `browser_tests.cjs` | 9 real-Chromium checks (needs playwright + headless Chromium) |
| `felt_castle_siege_review_and_spec.md` | Original v2.0 spec and review findings (partially outdated — dialogs/camera evolved since) |
| `NOISE_COMPLAINT_DESIGN.md` | Design bible for the next game (iOS/Swift) — the forward-looking document |
| `screenshot-*.png` | Verified captures: desktop, win state, round-over prompt, camera zoom-out (incl. level 3) |

## Building the deliverable from source

The single file is assembled by concatenation, and `index.html` is copied from it:

```bash
./build.sh
```

**Always edit `src/*`, then reassemble — never edit the assembled HTML.**

## Running the tests

`core_tests.cjs` and `ui_tests.cjs` need only Node 18+:

```bash
node core_tests.cjs   # 35 checks
node ui_tests.cjs     # 13 checks
```

`browser_tests.cjs` needs playwright-core and a Chromium binary:

```bash
npm install playwright-core   # in a scratch dir
# point CHROMIUM_PATH at any Chromium; symlink or copy the game HTML next to the script
CHROMIUM_PATH=/path/to/chromium node browser_tests.cjs   # 9 checks
```

Run all three before any commit. Capture exit codes directly (`node x.cjs > out 2>&1; echo $?`) — never `| tail -1`, which masks failures.

## Architecture

Three embedded scripts in one HTML file, identified by `id="planck-physics"`, `id="felt-siege-core"` and `id="felt-siege-ui"` (the test suites extract them by these ids — do not rename).

**Core (`src/core.js`)** is DOM-free and deterministic:
- `SiegeWorld`: step(dt), launch(pull), drag.begin/move/end/cancel, reset(level), snapshot(), drain() event queue
- Fixed-step physics (1/120s) through Planck.js. Positions stay in screen pixels in the game code; the engine works in metres (`SCALE` = 30 px per metre). Each body record carries `x, y, angle, vx, vy, av, hw, hh, hp`; the engine body sits on a hidden `pb` property
- Materials (`Materials` in core.js) set density, friction, bounce, health and toughness. Damage comes from the closing speed at each contact (read just before the engine solves it), times the other thing's weight, times the material's toughness. Blocks that fall off the ground count as knocked out
- After a win or loss the pieces keep settling for `endSettle` (2.5 s) with no damage or scoring
- Felt guards (`guard` material, 500 points each) sit in every level; the screen gives them faces that watch the boulder, worry, panic and speak
- Own goal: a boulder that rises at least 60 px and comes back down on the catapult (`CatapultZone`) loses the round (`lose` event with `reason: 'ownGoal'`)
- Wrong way: a shot fired to the left is handed back (`neighbour` event, shot refunded); the screen plays the angry neighbour and blocks firing until the boulder is back in the catapult
- `bump` events (any contact over 110 px/s) drive knock sounds, dust and screen shake
- Round resolution: shot ends when the boulder is gone, slow (< restSpeed 20), on timeout (12s), or all targets/crown conditions met
- Events emitted: `launch, hit, destroy, explode, ready, win, lose, reset`

**UI (`src/ui.js`)** owns everything visible:
- Canvas renders in world coordinates (1100×620, groundY 520); CSS scales the canvas to fit
- `updateCamera()` — flight camera follows the boulder with velocity lead, zooms 1.0→0.5 min, eases back after the shot
- Backdrop is a pre-rendered offscreen canvas covering the extended area (EXT: x −340..2130, y −470..810) so the zoomed-out view has no seams
- Delayed result dialogs (`ui.pendingResult`), round-over state (`ui.roundOver`, tap-anywhere restart), auto-pause/resume on visibility/blur
- Deterministic decoration via seeded RNG (`hashSeed(body.id)`) — keep it deterministic; tests depend on reproducibility

## Test contract strings that must not change

Status `'Ready to aim.'`, result titles `'Castle taken!'` and `'Own goal!'`, `'Round over'` status prefix after closing the dialog, save-status text containing `'unavailable'`, and the element IDs: `shot-count, score-value, best-value, status-text, save-status, angle-slider, power-slider, launch-btn, level-select, reset-btn, pause-btn, sound-btn, music-btn, inspector-toggle, inspector-panel, inspector-body, inspector-components, hitbox-toggle, result-dialog, result-title, result-detail, result-next, result-replay, result-close`.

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
