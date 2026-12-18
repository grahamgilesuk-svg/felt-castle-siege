// End-to-end check of the Feedback Kit test build in real Chromium.
// Usage: CHROMIUM_PATH=/path/to/chrome node dev/kit_browser_test.cjs
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const root = path.join(__dirname, '..');
const devHtml = path.join(__dirname, 'felt_castle_siege_dev.html');
let failures = 0;
function check(name, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); if (!ok) failures++; }

(async () => {
  // Release check (GEN-013): the public files must not contain the kit.
  for (const f of ['index.html', 'felt_castle_siege.html']) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    check(f + ' contains no Feedback Kit', !/FeedbackKit|feedback-kit/.test(t));
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('file://' + devHtml);
  await page.waitForFunction(() => window.FeedbackKit && window.FeltSiege && window.FeltSiege.getWorld() && document.getElementById('fk-btn'));
  check('Kit button shown with its label', await page.locator('[aria-label="Report something about this screen"]').isVisible());

  // Play: fire one shot, let it fly briefly.
  await page.click('#launch-btn');
  await page.waitForTimeout(700);
  const before = await page.evaluate(() => window.FeltSiege.getWorld().clock.stepsRun);
  await page.click('#fk-btn');
  await page.waitForSelector('#fk-panel');
  const s1 = await page.evaluate(() => ({ paused: window.FeltSiege.snapshot().paused, step: window.FeltSiege.getWorld().clock.stepsRun }));
  await page.waitForTimeout(400);
  const s2 = await page.evaluate(() => window.FeltSiege.getWorld().clock.stepsRun);
  check('Game pauses when the kit opens', s1.paused && s1.step === s2 && s1.step >= before, 'frozen at step ' + s1.step);
  check('Picture captured', await page.locator('#fk-pic canvas').isVisible());

  // Draw a line, write, save.
  const box = await page.locator('#fk-pic canvas').boundingBox();
  await page.mouse.move(box.x + 100, box.y + 100); await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 160, { steps: 5 }); await page.mouse.up();
  await page.fill('#fk-note', 'Test note: the boulder went through the wooden block without breaking it.');
  await page.click('text=Save note');
  await page.waitForSelector('#fk-panel', { state: 'detached', timeout: 4000 });
  const after = await page.evaluate(async () => ({ paused: window.FeltSiege.snapshot().paused, notes: (await window.FeedbackKit.notes()).length }));
  check('Note saved and panel closed', after.notes === 1);
  check('Game resumes when the panel closes', after.paused === false);
  await page.waitForTimeout(200);
  check('Waiting count shows 1', (await page.textContent('#fk-badge')) === '1');

  // Discard question appears in the panel (Claude pages block pop-up questions).
  await page.click('#fk-btn'); await page.waitForSelector('#fk-panel');
  await page.fill('#fk-note', 'to be discarded');
  await page.click('#fk-box > button:has-text("Close")');
  check('Discard question shown in the panel', await page.locator('text=Discard this note?').isVisible());
  await page.click('button:has-text("Discard")');
  await page.waitForSelector('#fk-panel', { state: 'detached' });

  // Export.
  await page.click('#fk-btn'); await page.waitForSelector('#fk-panel');
  await page.click('text=Saved notes');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Export all notes')]);
  const out = path.join(os.tmpdir(), dl.suggestedFilename());
  await dl.saveAs(out);
  check('Export file produced', fs.existsSync(out), dl.suggestedFilename());
  await page.click('#fk-box > button:has-text("Close")');

  // Replay the exported note against the game's own rules.
  const rep = execFileSync('node', [path.join(__dirname, 'replay_notes.cjs'), out], { encoding: 'utf8' });
  check('Exported note replays at the Exact level', /replay level: Exact/.test(rep));
  console.log(rep.trim().split('\n').map(l => '    ' + l).join('\n'));
  check('No page errors', errors.length === 0, errors.join('; '));
  await page.screenshot({ path: path.join(os.tmpdir(), 'kit-after.png') });
  await browser.close();
  console.log('\nFeedback Kit checks finished with ' + failures + ' failure(s).');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
