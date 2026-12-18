# BUILD HANDOVER: Feedback Kit (continue in any AI)

**Project:** Feedback Kit, a reusable in-app button for reporting problems and ideas to the developer AI, tested inside the web game Felt Castle Siege
**Date:** 18 December 2026 · Handover v2.2 · matches save point S-38 (kit 0.5)
**Kept up to date:** the developer AI updates this file at every save point.

**Task**
Continue building the Feedback Kit from its specification. This is an existing build, not a fresh one: read what is there, keep what works, and carry on from the next step below. Deliver working code and passing checks, not a plan or a rewritten specification.

**The one authority**
"Feedback Kit working file S-38 (kit 0.5 one route).md", with the saving design in "Feedback Kit saving architecture assessment v1.1.md" and "Feedback Kit saving architecture amendments v1.2.md" in the owner's Drive folder "Feedback Kit" (367 rules, arranged by function in section 2). Read section 2 (the rules), section 6 (what has been tested) and section 7 (progress) before starting. "Feedback Kit review v2.1 kit 0.3 against recast specification.md" in the same folder lists which rules are built. Appendix A, earlier save points, chats and the concept are background only. If they disagree with section 2 of S-38, section 2 wins. Review v2.1 overstated what is built (R-028): treat its "Built" marks as unproved.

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
CHROMIUM_PATH=/path/to/chrome node dev/kit_sensitive_test.cjs      # 27 "Private details kept out" checks in a made-up care record app
CHROMIUM_PATH=/path/to/chrome node dev/kit_features_test.cjs      # 18 checks: arrow, own screenshot, expected, severity, hide button, clearing, storage full
node dev/revlog_test.cjs                              # 40 revision-record engine checks
node dev/replacement_store_test.cjs                   # 21 replacements for ChatGPT's store checks (R-S1 to R-S20, with R-S6)
CHROMIUM_PATH=/path/to/chrome node dev/replacement_screen_test.cjs # 13 replacements for ChatGPT's screen checks (R-V1 to R-V12)
node dev/independent/run-store-with-kit-files.cjs     # ChatGPT's store file, unchanged (stops at its first check on kit 0.4: layout)
node dev/release_check.cjs                            # run before ANY push to main: the public game must hold no part of the kit
node dev/replay_notes.cjs "<exported notes>.zip"      # replays game notes against the game's own rules
```
If no browser is installed, run `npx playwright install chromium` once; the browser checks then use Playwright's own browser when CHROMIUM_PATH isn't set. The two game checks without a browser need only Node.
All 235 checks pass (kit 0.5: pictures live inside each version's record; deleting hides and destroys nothing; every write goes through publish() in store-revlog.js, rules R1 to R5). ChatGPT's kit 0.4 test: node dev/chatgpt-0.4-without-I06.cjs (17 of 19; I05 and I09 are stated storage limits; its original file stops at I06 because the kit refuses the write I06 waits for). Never edit the files in dev/independent/ (ChatGPT's tests). Build the public game only from `src/` as `HANDOVER.md` describes, and keep `index.html` and `felt_castle_siege.html` identical.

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
ChatGPT checks kit 0.5 using "Feedback Kit 0.5 check handover.md", against the finish line in D-126. Then build the parts of the saving design marked "not built yet" in S-38 section 2, with their breaking tests; then rebuild priority 2 (sensitive pictures and facts). Never overwrite a stored record: every change is a new record (store-revlog.js). Every built claim needs a test that tries to break it, run against the old code too.
Waiting on the owner: answers on four notes marked "fixed in development" in the Claude test copy.

**Checkpoints**
At each milestone: commit and push to `feedback-kit-test`, save the next save point (S-29 and so on) to the Drive folder "Feedback Kit", and update this handover. Each save point holds what's done, what remains, test results and the exact next step, so a new session can carry on without repeating work.

**What to hand back**
1. The working code on the branch, and the rebuilt development copies.
2. The checks, all passing, with any new check added only for a changed rule, a found fault or an open risk.
3. A short completion note: results of each check suite; what was tested for real versus simulated; known faults; anything not yet checked; and the exact actions still needed from the owner, as one short numbered list.

Report actual results only. A simulated test or a test that wasn't run is not proof that something works.
