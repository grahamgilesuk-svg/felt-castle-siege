# BUILD HANDOVER: Feedback Kit (continue in any AI)

**Project:** Feedback Kit, a reusable in-app button for reporting problems and ideas to the developer AI, tested inside the web game Felt Castle Siege
**Date:** 18 December 2026 · Handover v1.6 · matches save point S-32 and kit 0.3 with privacy and the smaller features
**Kept up to date:** the developer AI updates this file at every save point.

**Task**
Continue building the Feedback Kit from its specification. This is an existing build, not a fresh one: read what is there, keep what works, and carry on from the next step below. Deliver working code and passing checks, not a plan or a rewritten specification.

**The one authority**
"Feedback Kit working file S-28 (kit 0.3 full view and enforced statuses).md" in the owner's Drive folder "Feedback Kit": https://drive.google.com/file/d/1XVZY-_wfTpkwtAdMMvNPe3YvS77T6bNd/view (361 rules). Read section 2 (the rules), section 6 (what has been tested) and section 7 (progress) before starting. "Feedback Kit review v1.0 kit against specification.md" in the same folder lists which rules are built. Earlier save points, chats and the concept are background only. If they disagree with S-28, S-28 wins.

**Where everything is**
- Code: GitHub repository https://github.com/grahamgilesuk-svg/felt-castle-siege, branch `feedback-kit-test`. Kit files are in `dev/feedback-kit/` (core.js, platform-claude.js, platform-browser.js, host-page.js, vendor/html2canvas). The game's own connection is `dev/felt_castle_siege_connection.js`; the ordinary test app is `dev/test-app/app.html`. `dev/README.md` explains the layout. The repository's `HANDOVER.md` covers the game itself.
- The branch also holds game fixes (camera, end-of-round settling, fades) that are not live yet.
- Specification, reviews and save points: Drive folder "Feedback Kit". The process is "Specification Builder v2.6.md" in the Drive folder "Specification Builder".
- A private test copy of the game runs as a Claude page and keeps the owner's notes in its own store. Only Claude can update it. In any other AI, open `dev/felt_castle_siege_dev.html` in a browser instead: the kit then keeps notes in that browser (the "any browser" connector). To work on notes from the Claude copy, the owner exports them as a ZIP from Saved notes and gives you the file.

**How to build and check**
```
sh dev/build_dev.sh                                   # builds the two development copies with the kit
node core_tests.cjs                                   # 27 game rule checks (Node 18+)
node ui_tests.cjs                                     # 10 game screen checks
CHROMIUM_PATH=/path/to/chrome node browser_tests.cjs  # 9 game checks in a real browser (needs Playwright)
CHROMIUM_PATH=/path/to/chrome node dev/kit_browser_test.cjs        # 19 kit checks in the game, any-browser store
CHROMIUM_PATH=/path/to/chrome node dev/kit_claude_store_test.cjs   # 26 kit checks against a stand-in Claude page store
CHROMIUM_PATH=/path/to/chrome node dev/kit_test_app_test.cjs       # 9 kit checks in the ordinary test app
node dev/privacy_test.cjs                             # 22 private-detail checks with made-up details
CHROMIUM_PATH=/path/to/chrome node dev/kit_sensitive_test.cjs      # 22 "Private details kept out" checks in a made-up care record app
CHROMIUM_PATH=/path/to/chrome node dev/kit_features_test.cjs      # 18 checks: arrow, own screenshot, expected, severity, hide button, clearing, storage full
node dev/release_check.cjs                            # run before ANY push to main: the public game must hold no part of the kit
node dev/replay_notes.cjs "<exported notes>.zip"      # replays game notes against the game's own rules
```
If no browser is installed, run `npx playwright install chromium` once; the browser checks then use Playwright's own browser when CHROMIUM_PATH isn't set. The two game checks without a browser need only Node.
All 170 checks pass. Build the public game only from `src/` as `HANDOVER.md` describes, and keep `index.html` and `felt_castle_siege.html` identical.

**Keep and protect**
- Never put the kit into `index.html` or `felt_castle_siege.html` (the public game). `dev/kit_browser_test.cjs` checks this.
- Never push to `main`: that publishes the live game. Ask the owner first, every time. If you can read the repository but not push to it, tell the owner: giving an AI write access is their decision.
- Never delete or rewrite the owner's notes. When writing to a note, read it again first, add history entries only after the existing ones, and follow the status table and field rules (LOOP-010, LOOP-021, LOOP-024).
- Put no personal name or personal details in code, settings or documents; write "the owner" (GEN-021).
- Use made-up test data.

**How to work**
- Make routine decisions yourself. Ask the owner only about paid services, sharing information, deleting information or going live, and about anything genuinely theirs to decide. Suggested answers are accepted unless the owner objects.
- Check that a feature actually works where the kit will run before depending on it; documentation is not proof.
- If a rule can't be met, say which rule and offer the smallest workable alternative. Don't weaken it quietly.
- Speak plainly, with no jargon. Put anything the owner must type or tap on its own line. Say in every reply what the next step is.
- Out of scope until the owner asks: putting the game changes live; a native iPhone game.

**Next step**
1. Privacy (Phase B): built; "Private details kept out" passes in a browser (`dev/kit_sensitive_test.cjs`) and its picture, warning and save steps passed on the owner's iPad in the "Care record test copy (made-up, privacy check)" Claude page. "Feedback Kit privacy review v1.0.md" in the Drive folder lists every privacy rule as built, partly built or not built. Restore now re-checks notes coming into a sensitive app (PRV-047, PRV-048, PRV-074) and unsafe state types stop the kit starting (PRV-038). Before the kit goes into any app holding health, money or case details, try the chat and export steps once on a device (FIT-011).
2. Then the smaller features listed in review v1.0 item 7 (own screenshot, arrow tool, "What did you expect?", severity, hide button, clearing old notes, storage-full message, automatic release check).
3. Then a connector for the next AI, after checking its current help (CON-013).
Waiting on the owner: answers on four notes marked "fixed in development" in the Claude test copy.

**Checkpoints**
At each milestone: commit and push to `feedback-kit-test`, save the next save point (S-29 and so on) to the Drive folder "Feedback Kit", and update this handover. Each save point holds what's done, what remains, test results and the exact next step, so a new session can carry on without repeating work.

**What to hand back**
1. The working code on the branch, and the rebuilt development copies.
2. The checks, all passing, with any new check added only for a changed rule, a found fault or an open risk.
3. A short completion note: results of each check suite; what was tested for real versus simulated; known faults; anything not yet checked; and the exact actions still needed from the owner, as one short numbered list.

Report actual results only. A simulated test or a test that wasn't run is not proof that something works.
