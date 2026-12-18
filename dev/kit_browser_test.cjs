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
  const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM_PATH || (require('fs').existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)) });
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
  check('Export file produced as a ZIP', fs.existsSync(out) && /notes \d{4}-\d{2}-\d{2}\.zip$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  // An independent program must be able to open it (HND-003): Python's own ZIP reader.
  const listing = execFileSync('python3', ['-c', 'import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; n=json.loads(z.read("notes.json")); print(sorted(z.namelist())); print(len(n["notes"]), n["notes"][0]["pictureFile"], len(z.read(n["notes"][0]["pictureFile"])))', out], { encoding: 'utf8' });
  check('ZIP opens elsewhere with notes, picture and read-me', /notes\.json/.test(listing) && /read-me\.txt/.test(listing) && /pictures\/n/.test(listing), listing.trim().replace(/\n/g, ' | '));
  await page.click('#fk-saved .fk-open >> nth=0');
  check('Full view opens with the note and its history', /Test note: the boulder/.test(await page.textContent('#fk-note-view')) && /History/.test(await page.textContent('#fk-note-view')));
  const [dl1] = await Promise.all([page.waitForEvent('download'), page.click('#fk-note-view button:text-is("Export this note")')]);
  check('Single note exported', / note n[a-z0-9]+\.zip$/.test(dl1.suggestedFilename()), dl1.suggestedFilename());
  await page.click('#fk-box > button:has-text("Close")');

  // Restore (HND-004, HND-007, HND-011, HND-012): delete the note, restore it, restore again, try a damaged file.
  const zipB64 = fs.readFileSync(out).toString('base64');
  const rt = await page.evaluate(async (b64) => {
    const u8 = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const pic = (n) => (n.pictureId && localStorage.getItem('feedbackkit-img-felt-castle-siege-' + n.pictureId) || '').length;   // kit 0.4: pictures stored separately
    const before = JSON.stringify((await FeedbackKit.notes()).map(n => [n.id, n.note, pic(n)]));
    Object.keys(localStorage).filter(k => k.startsWith('feedbackkit-rec-felt-castle-siege-') || k.startsWith('feedbackkit-img-felt-castle-siege-')).forEach(k => localStorage.removeItem(k));   // storage lost
    const m1 = await FeedbackKit.restoreZip(u8);
    const after = await FeedbackKit.notes();
    const same = JSON.stringify(after.map(n => [n.id, n.note, pic(n)])) === before && pic(after[0]) > 1000;
    const m2 = await FeedbackKit.restoreZip(u8);
    const bad = u8.slice(); bad[200] ^= 255;
    let m3 = ''; try { await FeedbackKit.restoreZip(bad); } catch (e) { m3 = e.message; }
    const count = (await FeedbackKit.notes()).length;
    return { m1, same, m2, m3, count, last: after[0].history.slice(-1)[0].action };
  }, zipB64);
  check('Restore brings back the note and its picture unchanged', rt.same && /^Restored 1 notes\. 0 were/.test(rt.m1), rt.m1);
  check('Restore records it in the history', rt.last === 'restored from a file');
  check('Restoring again changes nothing', /^Restored 0 notes\. 1 were already here/.test(rt.m2) && rt.count === 1, rt.m2);
  check('A damaged file is refused with nothing changed', /can't be restored: .*Nothing was changed\./.test(rt.m3) && rt.count === 1, rt.m3);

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
