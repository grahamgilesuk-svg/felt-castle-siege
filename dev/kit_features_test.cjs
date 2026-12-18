// Checks the kit's smaller features in the game, using the any-browser store:
// arrow tool, picture flag, own screenshot, "What did you expect?", severity, hide button,
// clearing old finished notes and the storage-full message.
// Usage: CHROMIUM_PATH=/path/to/chrome node dev/kit_features_test.cjs
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const url = 'file://' + path.join(__dirname, 'felt_castle_siege_dev.html');
const KEY = 'feedbackkit-rec-felt-castle-siege-', OLDKEY = 'feedbackkit-note-felt-castle-siege-';   // kit 0.4 records; the old per-note format is read only
(async () => {
  const b = await chromium.launch({ executablePath: (process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)) });
  let fails = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
  const ctx = await b.newContext({ viewport: { width: 1000, height: 900 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(url); await p.waitForSelector('#fk-btn');
  const notes = () => p.evaluate(() => FeedbackKit.notes());

  // Arrow, flag, expected, severity (EXP-001, EXP-002, EXP-012, CAP-006).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-pic canvas'); await p.waitForTimeout(300);
  await p.click('#fk-picarea button:text-is("Arrow")');
  ok('Arrow tool selected', await p.locator('#fk-picarea button.fk-on:text-is("Arrow")').count() === 1);
  const box = await p.locator('#fk-pic canvas').boundingBox();
  const before = await p.evaluate(() => document.querySelector('#fk-pic canvas').toDataURL());
  await p.mouse.move(box.x + 60, box.y + 60); await p.mouse.down(); await p.mouse.move(box.x + 200, box.y + 120, { steps: 6 }); await p.mouse.up();
  ok('Drawing an arrow changes the picture', before !== await p.evaluate(() => document.querySelector('#fk-pic canvas').toDataURL()));
  await p.check('#fk-picarea input[type=checkbox]');
  await p.fill('#fk-note', 'Feature check note.');
  await p.fill('#fk-expected', 'The boulder should bounce.');
  await p.click('#fk-box button:text-is("Annoying")');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  let n = (await notes())[0];
  ok('Saved with the drawing, the flag, what was expected and how bad', n.drawn === true && n.pictureFlagged === true && n.expected === 'The boulder should bounce.' && n.severity === 'Annoying', JSON.stringify({ drawn: n.drawn, flag: n.pictureFlagged, expected: n.expected, severity: n.severity }));

  // Own screenshot (CAP-007, CAP-011, CAP-014 to CAP-018).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-pic canvas'); await p.waitForTimeout(300);
  const txt = path.join(os.tmpdir(), 'not-a-picture.txt'); fs.writeFileSync(txt, 'hello');
  let [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Use my own screenshot')]); await fc.setFiles(txt);
  await p.waitForTimeout(200);
  ok('A file that isn\'t a picture is refused, keeping the picture', /Please choose a JPEG or PNG picture\./.test(await p.textContent('#fk-ownmsg')) && await p.locator('#fk-pic canvas').count() === 1);
  const big = path.join(os.tmpdir(), 'too-big.png'); fs.writeFileSync(big, Buffer.alloc(11 * 1048576));
  [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Use my own screenshot')]); await fc.setFiles(big);
  await p.waitForTimeout(300);
  ok('A picture over 10 MB is refused', /larger than 10 MB/.test(await p.textContent('#fk-ownmsg')));
  const broken = path.join(os.tmpdir(), 'broken.png'); fs.writeFileSync(broken, Buffer.from('not really a png'));
  [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Use my own screenshot')]); await fc.setFiles(broken);
  await p.waitForTimeout(400);
  ok('A picture that won\'t open is refused', /couldn't be opened/.test(await p.textContent('#fk-ownmsg')));
  const box2 = await p.locator('#fk-pic canvas').boundingBox();
  await p.mouse.move(box2.x + 50, box2.y + 50); await p.mouse.down(); await p.mouse.move(box2.x + 90, box2.y + 90, { steps: 3 }); await p.mouse.up();
  [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Use my own screenshot')]); await fc.setFiles(path.join(__dirname, '..', 'screenshot-mobile.png'));
  await p.waitForTimeout(400);
  ok('With drawing on the picture, replacing it asks first', await p.locator('text=Replacing the picture will remove your drawing. Carry on?').count() === 1);
  await p.click('button:text-is("Replace")'); await p.waitForTimeout(400);
  ok('Own screenshot shown with the reminder to check it', await p.locator('text=Check your screenshot for private details before saving.').count() === 1 && await p.locator('#fk-pic canvas').count() === 1);
  await p.fill('#fk-note', 'With my own screenshot.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  n = (await notes()).find(x => x.note === 'With my own screenshot.');
  const ownPic = (n && n.picture) || '';   // kit 0.5: the picture is inside the note
  ok('Saved as "own screenshot", with no drawing', n && n.pictureStatus === 'own screenshot' && n.drawn === false && /^data:image\/jpeg/.test(ownPic), n && n.pictureStatus);

  // Hide button, remembered across a reload (OPN-005, OPN-008).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel');
  await p.click('#fk-box > button:text-is("Hide button")');
  await p.waitForSelector('#fk-panel', { state: 'detached' });
  ok('Hide button turns the button into a narrow tab', await p.evaluate(() => { const b = document.getElementById('fk-btn'); return b.classList.contains('fk-tab') && b.getAttribute('aria-label') === 'Show the feedback button' && b.offsetWidth >= 44 && b.offsetHeight >= 44; }));
  await p.reload(); await p.waitForSelector('#fk-btn'); await p.waitForTimeout(300);
  ok('Still hidden after the game reloads', await p.evaluate(() => document.getElementById('fk-btn').classList.contains('fk-tab')));
  await p.click('#fk-btn');
  ok('Tapping the tab brings the button back without opening the panel', await p.evaluate(() => !document.getElementById('fk-btn').classList.contains('fk-tab') && !document.getElementById('fk-panel')));

  // Clearing finished notes older than 90 days, never automatically (SAV-009, SAV-016, SAV-021).
  await p.evaluate(async () => {                   // the developer AI adds a version marking an old note finished (a new record, never an edit)
    const REC = 'feedbackkit-rec-felt-castle-siege-';
    const adapter = { put: async (n, x) => localStorage.setItem(REC + n, x), get: async (n) => localStorage.getItem(REC + n), del: async (n) => localStorage.removeItem(REC + n),
      list: async () => ({ items: Object.keys(localStorage).filter(k => k.startsWith(REC)).map(k => ({ name: k.slice(REC.length), text: localStorage.getItem(k) })), complete: true }) };
    const e = FeedbackKitRevlog.makeEngine(adapter, { who: 'Claude' });
    const first = (await FeedbackKit.notes())[0]; const st = JSON.parse(JSON.stringify(first)); delete st.revision; delete st.id;
    Object.assign(st, { status: 'done', note: 'An old finished note', history: [{ date: '2026-01-02T10:00:00+00:00', who: 'Owner', field: 'status', action: 'changed', previous: 'fixed in development', new: 'done' }] });
    const c = await e.createNote(st, 'nold000000001'); await e.sendPlaceholder(c.placeholder); await e.send(c.change);
  });
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  ok('Opening Saved notes shows no stray message', !/\[object/.test(await p.textContent('#fk-saved')));
  ok('Offer to clear the 1 finished note older than 90 days', await p.locator('text=Clear 1 finished notes older than 90 days').count() === 1);
  ok('Nothing cleared automatically', (await notes()).some(x => x.id === 'nold000000001'));
  await p.click('text=Clear 1 finished notes older than 90 days');
  await p.click('#fk-saved button:text-is("Clear")'); await p.waitForTimeout(400);
  ok('After asking, it clears just that note and says so', !(await notes()).some(x => x.id === 'nold000000001') && /Cleared 1 notes\./.test(await p.textContent('#fk-saved')));
  await p.click('#fk-saved button:text-is("Back")'); await p.click('#fk-box > button:has-text("Close")');

  // Storage full (SAV-020).
  await p.evaluate((k) => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (key, v) { if (key.startsWith(k)) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, key, v); }; }, KEY);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel');
  await p.fill('#fk-note', 'This one will not fit.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForTimeout(400);
  ok('Storage full: says so, keeps the words, panel stays open', /Storage is full\. To make room, delete old notes\. You can export them first to keep a copy\./.test(await p.textContent('#fk-box')) && await p.inputValue('#fk-note') === 'This one will not fit.');
  ok('No page errors', errs.length === 0, errs.join('; '));
  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
