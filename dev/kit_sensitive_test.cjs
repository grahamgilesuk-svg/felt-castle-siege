// "Private details kept out" (FIT-011, concept section 8), in a made-up care record app.
// Every private detail on the page is drawn in pure red and the password in pure green, so the
// picture can be checked pixel by pixel. A control run without the sensitive flag must still show
// red, proving the check can see it. Usage: CHROMIUM_PATH=/path/to/chrome node dev/kit_sensitive_test.cjs
'use strict';
const path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const url = 'file://' + path.join(__dirname, 'test-app', 'test_app_sensitive_dev.html');
const SECRETS = ['ann example', '943 476 5919', '9434765919', 'ab1 2cd', '07700 900123', 'secret-pass'];
const mock = `(() => {
  const docs = new Map(), blobs = new Map(); let n = 0;
  const snap = (v) => ({ exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)) });
  const db = { doc: (p) => ({ acquire: async (o) => { const L = (window.__leases = window.__leases || new Map()); const cur = L.get(p); if (window.__leaseRefuse || (cur && cur.holder !== o.holder && cur.until > Date.now())) return { acquired: false }; L.set(p, { holder: o.holder, until: Date.now() + o.ttlMs }); return { acquired: true }; }, set: async (v) => { docs.set(p, JSON.parse(JSON.stringify(v))); }, update: async (v) => { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); }, get: async () => snap(docs.get(p)), delete: async () => { docs.delete(p); } }),
    collection: (c) => ({ get: async () => ({ docs: [...docs.entries()].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => snap(v)) }) }) };
  const assets = { upload: async (b) => { const id = 'a' + (++n); blobs.set(id, b); return { id }; }, delete: async (id) => ({ deleted: blobs.delete(id) }), list: async () => ({ usage: { bytes: 1, maxBytes: 1048576 } }) };
  const sample = async (msgs, opts) => { window.__sent = JSON.stringify(msgs); const t = 'I can see the record for Ann Example on 943 476 5919.'; opts.onText && opts.onText({ text: t }); return { text: t }; };
  sample.limits = async () => ({ images: true });
  window.__mock = { docs, blobs, saved: [] };
  const downloads = { save: async (r) => { window.__mock.saved.push(r.filename); return { status: 'saved' }; } };
  window.claude = { use: (name) => new Promise(r => setTimeout(() => r({ db, assets, downloads, user: { isOwner: async () => true }, sample }[name] || null), 30)) };
})();`;
// Count pure red and pure green pixels in the kit's picture (allowing for JPEG softening).
const COUNT = `(() => { const c = document.querySelector('#fk-pic canvas'); if (!c || !c.width) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let red = 0, green = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] < 70 && d[i + 2] < 70) red++; if (d[i + 1] > 200 && d[i] < 70 && d[i + 2] < 70) green++; }
  return { red, green, size: c.width + 'x' + c.height }; })()`;
(async () => {
  const b = await chromium.launch({ executablePath: (process.env.CHROMIUM_PATH || (require('fs').existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)) });
  let fails = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
  async function open(q, withClaude) {
    const p = await b.newPage({ viewport: { width: 390, height: 900 } });
    p.errs = []; p.on('pageerror', e => { if (!/Could not load readings/.test(e.message)) p.errs.push(e.message); });
    if (withClaude) await p.addInitScript(mock);
    await p.goto(url + (q || ''));
    await p.waitForFunction(() => window.FeedbackKit && FeedbackKit.mode() !== 'starting');
    return p;
  }
  // 1. Settings missing: the kit refuses to start (PRV-004).
  let p = await open('?nosurvey=1');
  await p.waitForTimeout(300);
  ok('Without a privacy survey the kit refuses to start, with a fixed error', /privacy settings missing/.test(await p.evaluate(() => FeedbackKit.mode())) && await p.evaluate(() => FeedbackKit.errors().some(e => e.message === 'Privacy settings missing')), await p.evaluate(() => FeedbackKit.mode()));
  await p.close();

  p = await open('?badtype=1'); await p.waitForTimeout(300);
  ok('A free-text safe state type makes the kit refuse to start (PRV-038)', /privacy settings unsafe/.test(await p.evaluate(() => FeedbackKit.mode())));
  await p.close();

  // 2. Control: not marked sensitive. Red shows; the password (green) is still covered (PRV-002).
  p = await open('?plain=1');
  await p.waitForSelector('#fk-btn'); await p.click('#fk-btn'); await p.waitForSelector('#fk-pic canvas'); await p.waitForTimeout(400);
  let px = await p.evaluate(COUNT);
  ok('Control (ordinary app): private red text visible, so the check can see it', px && px.red > 500, JSON.stringify(px));
  ok('Every app: the password field is covered', px && px.green === 0, JSON.stringify(px));
  // A note made in this unprotected copy, full of made-up details, exported for the restore check below.
  await p.fill('#fk-note', 'Made in the unprotected copy.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  await p.click('#patient'); await p.click('#readings'); await p.waitForTimeout(100);
  const plainZip = await p.evaluate(async () => {
    const notes = await FeedbackKit.notes(); const n = notes[0];
    n.waypoint.taps.push({ time: 'x', screen: 'Visit notes for Ann Example', control: 'Ann Example' });
    n.waypoint.heading = 'Visit notes for Ann Example'; n.waypoint.errors.push({ time: 'x', message: 'Could not load readings for Ann Example' });
    n.state = { status: 'supplied', report: { visits: 3, patient: 'Ann Example', nhs: '9434765919' } };
    n.chat = [{ who: 'Claude', text: 'Ann Example is on 943 476 5919.', time: 'x' }];
    localStorage.setItem('feedbackkit-note-care-record-test-' + n.id, JSON.stringify(n));
    return Array.from(await FeedbackKit.exportZip());
  });
  await p.close();

  // 3. Sensitive app: nothing private in the picture (PRV-014, PRV-060, PRV-059, PRV-015).
  p = await open('', true);
  await p.waitForSelector('#fk-btn');
  await p.click('#patient');                                        // a tap on private text
  await p.click('#readings');                                       // a safe button, which also raises an error naming the patient
  await p.waitForTimeout(100);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-pic canvas'); await p.waitForTimeout(400);
  px = await p.evaluate(COUNT);
  ok('Sensitive app: no private red and no password green anywhere in the picture', px && px.red === 0 && px.green === 0, JSON.stringify(px));

  // 4. The owner's words: a warning line after a 2-second pause, then a check at saving (PRV-042, PRV-024, PRV-025, PRV-026).
  await p.fill('#fk-note', 'The NHS number 943 476 5919 is shown twice on this screen.');
  await p.waitForTimeout(2300);
  ok('A warning line appears under the note after a pause, without stopping typing', /This may be a private detail: 943 476 5919/.test(await p.textContent('#fk-warn')));
  // 5. The chat box checks before sending (CHT-009, CHT-010), sends safe facts, and hides details in the answer (CHT-011).
  await p.fill('#fk-ask', 'Why is Ann Example shown here?');
  await p.click('text=Ask Claude');
  ok('Chat: a private detail is caught before anything is sent', await p.locator('#fk-chatcheck').count() === 1 && await p.evaluate(() => window.__sent === undefined));
  await p.click('#fk-chatcheck >> text=Remove and send');
  await p.waitForFunction(() => window.__sent);
  const sent = (await p.evaluate(() => window.__sent)).toLowerCase();
  ok('Chat: nothing private reaches the AI (question, note or facts)', !SECRETS.some(s => sent.includes(s)), SECRETS.filter(s => sent.includes(s)).join(', '));
  await p.waitForFunction(() => !/Thinking/.test(document.querySelector('.fk-ai').textContent));
  ok('Chat: a private detail in the AI\'s answer is hidden', /\[hidden\]/.test(await p.textContent('.fk-ai')) && !/Ann Example/.test(await p.textContent('.fk-ai')));
  ok('The note box was cleaned too, showing [removed]', /\[removed\]/.test(await p.inputValue('#fk-note')) && !/943 476 5919/.test(await p.inputValue('#fk-note')));
  // Save: nothing left to warn about, so it saves straight away.
  await p.click('#fk-box > button:has-text("Save note")');
  await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  const note = (await p.evaluate(async () => await FeedbackKit.notes()))[0];
  const auto = JSON.stringify(Object.assign({}, note, { note: '', chat: [] })).toLowerCase();
  ok('Saved note: no made-up private detail anywhere in the automatic evidence', !SECRETS.some(s => auto.includes(s)), SECRETS.filter(s => auto.includes(s)).join(', '));
  ok('Taps: the private one is [hidden], the safe button keeps its name', note.waypoint.taps.some(t => t.control === '[hidden]') && note.waypoint.taps.some(t => t.control === 'readings'), JSON.stringify(note.waypoint.taps.map(t => t.control)));
  ok('Host error: message withheld, with its type and place', note.waypoint.errors.length > 0 && /^Error message withheld \(Error, test_app_sensitive_dev\.html:\d+\)$/.test(note.waypoint.errors[0].message), note.waypoint.errors[0] && note.waypoint.errors[0].message);
  ok('State report: safe items kept, private ones left out and counted', note.state.report.visits === 3 && note.state.report.screen === 'record' && !('patient' in note.state.report) && note.state.leftOut === '2 items left out for privacy', JSON.stringify(note.state));
  ok('History records the removal without the words', note.history.some(h => h.action === 'removed a private detail') && !JSON.stringify(note.history).includes('943'));
  ok('Privacy summary recorded on the note', /areas covered/.test(note.privacy || ''), note.privacy);
  ok('Conversation stored without the detail the owner removed', !JSON.stringify(note.chat).toLowerCase().includes('ann example'), JSON.stringify(note.chat).slice(0, 120));

  // The privacy summary shows in the note's full view (PRV-032).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.click('#fk-saved .fk-open >> nth=0');
  ok('Full view shows the privacy summary', /Privacy: \d+ details hidden/.test(await p.textContent('#fk-note-view')));
  await p.click('#fk-note-view button:text-is("Back to the list")'); await p.click('#fk-saved button:text-is("Back")'); await p.click('#fk-box > button:has-text("Close")');
  // 6. Save check: words with a detail and "Remove all and save" (PRV-055).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel');
  await p.fill('#fk-note', 'Ring the daughter on 07700 900123 about it.');
  await p.click('#fk-box > button:has-text("Save note")');
  ok('At saving, the details are listed with the three choices', await p.locator('#fk-check >> text=Remove all and save').count() === 1 && await p.locator('#fk-check >> text=Save as written').count() === 1 && await p.locator('#fk-check >> text=Keep editing').count() === 1);
  await p.click('#fk-check >> text=Remove all and save');
  await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  const n2 = (await p.evaluate(async () => await FeedbackKit.notes())).find(n => /daughter/.test(n.note));
  ok('Remove all and save: saved as "[removed]", every other word unchanged', n2 && n2.note === 'Ring the daughter on [removed] about it.', n2 && n2.note);

  // 7. Export asks first (PRV-034).
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  await p.click('text=Export all notes');
  ok('Export asks before making a file that may hold private details', await p.locator('text=This file may hold health, money or case details. Keep it somewhere private.').count() === 1);
  await p.click('button:text-is("Cancel")');
  await p.click('#fk-box > button:has-text("Close")');

  // 8. A screen not in the survey: picture withheld and its name hidden (PRV-016, PRV-054, PRV-062).
  await p.click('#visit'); await p.waitForTimeout(100);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.waitForTimeout(200);
  ok('Screen not in the survey: no picture, with the withheld message', await p.locator('#fk-pic canvas').count() === 0 && await p.locator('text=The picture wasn\'t kept because private parts of the screen couldn\'t be covered.').count() === 1);
  await p.fill('#fk-note', 'Checking a screen outside the survey.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 6000 });
  const n3 = (await p.evaluate(async () => await FeedbackKit.notes())).find(n => /outside the survey/.test(n.note));
  ok('Its note: screen name and heading [hidden], picture "withheld"', n3.waypoint.screen === '[hidden]' && n3.waypoint.heading === '[hidden]' && /^withheld/.test(n3.pictureStatus), n3.waypoint.screen + ' / ' + n3.pictureStatus);
  // 9. Restoring that unprotected note into the sensitive app checks it again (PRV-047, PRV-048, PRV-074).
  const rs = await p.evaluate(async (bytes) => {
    const m = await FeedbackKit.restoreZip(new Uint8Array(bytes));
    const n = (await FeedbackKit.notes()).find(x => /unprotected copy/.test(x.note));
    return { m, n };
  }, plainZip);
  const rn = rs.n || {}, rtext = JSON.stringify(Object.assign({}, rn, { note: '' })).toLowerCase();
  ok('Restore into the sensitive app: note added', /^Restored 1 notes/.test(rs.m), rs.m);
  ok('Restored note: picture withheld, taps and heading [hidden], state and AI answer cleaned', /^withheld \(restored from a copy without privacy protection\)/.test(rn.pictureStatus) && !rn.pictureId &&
    rn.waypoint.taps.every(t => t.control === '[hidden]') && rn.waypoint.heading === '[hidden]' && !('patient' in rn.state.report) && rn.protection === 'sensitive app', rn.pictureStatus + ' / ' + JSON.stringify(rn.waypoint.taps.map(t => t.control)));
  ok('Restored note: no made-up private detail anywhere', !SECRETS.some(s => rtext.includes(s)), SECRETS.filter(s => rtext.includes(s)).join(', '));
  ok('No unexpected page errors', p.errs.length === 0, p.errs.join('; '));
  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
