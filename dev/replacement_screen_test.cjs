// Replacement screen tests for ChatGPT's safe-saving-screen.cjs (assessment v1.1 section 10, R-V1 to R-V12).
// Same scenarios and the same stand-in store as ChatGPT's file; outcomes are read through the kit
// (FeedbackKit.notes(), the screen) so the file runs on kit 0.3 and 0.4. Layout-specific setup
// (how the developer AI's change or another device's deletion is written) is done the way each
// version stores notes. Run from the repository root after building:
//   CHROMIUM_PATH=/path/to/chrome node dev/replacement_screen_test.cjs
'use strict';
const { chromium } = require('playwright');
const url = require('url').pathToFileURL(process.cwd() + '/dev/felt_castle_siege_dev.html').href;
let fails = 0;
const test = (name, pass, data) => { console.log((pass ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(data)); if (!pass) fails++; };
async function setup() {
  window.records = new Map(); window.files = new Set(); window.attempts = 0; window.uploads = 0;
  const snap = v => ({ exists: v !== undefined, data: () => v === undefined ? undefined : structuredClone(v) });
  const db = { doc: k => ({
      acquire: async () => ({ acquired: true }),
      get: async () => snap(records.get(k)),
      set: async v => { if (window.holdSet && k.includes('/chg-') && !window.setHeldOnce) { window.setHeldOnce = true; await new Promise(r => window.releaseSet = r); } attempts++; if (window.refuse) throw { code: 'invalid_argument' }; if (window.ignoreDelWrite && k.includes('/del-')) return; records.set(k, structuredClone(v)); },
      update: async v => Object.assign(records.get(k), v),
      delete: async () => { if (!window.ignoreDelete) records.delete(k); } }),
    collection: c => ({ get: async () => ({ docs: [...records.entries()].filter(([k]) => k.startsWith(c + '/') && k.slice(c.length + 1).indexOf('/') < 0).map(([, v]) => snap(v)), metadata: { fromCache: false } }) }) };
  const assets = { upload: async () => { const id = 'pic' + (++uploads); if (window.hold && uploads === 1) await new Promise(r => window.release = r); if (window.failUpload) throw { code: 'unavailable' }; files.add(id); return { id }; },
    delete: async id => { if (window.keepFiles) throw { code: 'unavailable' }; return { deleted: files.delete(id) }; },
    list: async () => ({ assets: [...files].map(id => ({ id })), usage: { bytes: 0, maxBytes: 100, files: files.size, maxFiles: 100 } }) };
  window.claude = { use: async k => ({ db, assets, user: { isOwner: async () => true } }[k] || null) };
  const appId = 'felt-castle-siege', REC = 'devnotes/rec/r/';
  const NEW = () => !!window.FeedbackKitRevlog;
  const adapter = { put: async (n, t) => records.set(REC + n, { n, t }), get: async n => (records.get(REC + n) || {}).t || null,
    list: async () => ({ items: [...records.entries()].filter(([k]) => k.startsWith(REC)).map(([, v]) => ({ name: v.n, text: v.t })), complete: true }), del: async n => records.delete(REC + n) };
  window.T = {
    notes: () => FeedbackKit.notes(),
    // the developer AI (or another device) changes a note: 0.4 adds a change record; 0.3 changed the note in place
    change: async (id, fields) => {
      if (NEW()) { const e = FeedbackKitRevlog.makeEngine(adapter, { who: 'Claude' }); const st = await e.read(); const v = st.notes[id]; return e.send(await e.prepareChange(id, Object.assign(JSON.parse(JSON.stringify(v.current.state)), fields), v)); }
      const r = records.get('devnotes/' + id); Object.assign(r, fields, { revision: (r.revision || 1) + 1 });
    },
    // another device deletes a note
    deleteElsewhere: async (id) => {
      if (NEW()) { const body = { kind: 'del', v: 1, note: id, id: 'x' + Date.now(), approved: [], at: new Date().toISOString(), by: 'other device' }; const s = await FeedbackKitRevlog.seal(body); return adapter.put(s.name, s.text); }
      records.set('devnotes/del-' + id, { id, deletedMarker: true });
    },
    enqueue: note => { const e = { appId, queued: 'x', note }; if (NEW() || localStorage.getItem('feedbackkit-q-probe') !== null || true) localStorage.setItem('feedbackkit-q-' + appId + '-' + note.id, JSON.stringify(e)); localStorage.setItem('feedbackkit-queue-' + appId, JSON.stringify([e])); }
  };
}
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = async () => { const p = await b.newPage(); p.setDefaultTimeout(25000); await p.addInitScript(setup); await p.goto(url); await p.waitForSelector('#fk-btn'); return p; };
  const save = async (p, words = 'Sample') => { await p.click('#fk-btn'); await p.fill('#fk-note', words); await p.click('#fk-box > button:has-text("Save note")'); };
  const closed = (p, ms = 12000) => p.waitForSelector('#fk-panel', { state: 'detached', timeout: ms }).then(() => true, () => false);
  const list = async (p) => { await p.click('#fk-btn'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved'); };
  const NEWCODE = (p) => p.evaluate(() => !!window.FeedbackKitRevlog);
  try {
    console.log('Code under test: ' + ((await NEWCODE(await (async () => { const p = await page(); const r = p; return r; })())) ? 'kit 0.4' : 'kit 0.3'));
    const NEWK = await (async () => { const p = await page(); const r = await p.evaluate(() => /0\.[5-9]/.test(document.body.innerText) || !!(window.FeedbackKitRevStore && !window.FeedbackKitRevStore.make.toString().includes('finishPicture'))); await p.close(); return r; })();
    if (NEWK) {
      // R-V1 (kit 0.5): the note's own record is held past the real 15-second time limit, retried, then lands
      { const p = await page(); await p.evaluate(() => { window.holdSet = true; }); await save(p);
        await p.waitForFunction(() => window.releaseSet, null, { timeout: 25000 }); await p.waitForTimeout(16000);
        await p.evaluate(() => FeedbackKit.retryNow().catch(() => {})); await p.evaluate(() => releaseSet()); await p.waitForTimeout(800);
        await p.evaluate(() => FeedbackKit.retryNow()); await p.waitForTimeout(300);
        const r = await p.evaluate(async () => { const n = await T.notes(); return [n.length, [...records.keys()].filter(k => k.includes('/chg-')).length, FeedbackKit.queued().length, !!(n[0] && n[0].picture && n[0].picture.length > 1000)]; });
        test('R-V1 note record held past the real 15 s time limit, retried, then lands: one note, one version, nothing waiting, picture inside', r[0] === 1 && r[1] === 1 && r[2] === 0 && r[3], r); await p.close(); }
      // R-V2 (kit 0.5): the picture store and the device's picture storage both fail; the picture is still saved inside the note
      { const q = await page();
        await q.evaluate(() => { window.failUpload = true; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('feedbackkit-pics-')) throw Error('full'); set.call(this, k, v); }; });
        await save(q); await closed(q);
        const n = await q.evaluate(async () => { const l = await T.notes(); return l[0] ? [l[0].picture ? l[0].picture.length : 0, uploads] : [0, uploads]; });
        test('R-V2 with the picture store and device picture storage failing, the picture is still saved inside the note', n[0] > 1000 && n[1] === 0, n); await q.close(); }
      console.log('N/A  R-V3 — a picture can no longer be lost on its own; it is saved inside the note (owner decision, S-38)');
    } else {
      // R-V1: an upload held past the real 15-second save time limit, a retry, then the held upload finishes
    { const p = await page(); await p.evaluate(() => { window.hold = true; }); await save(p);
      await p.waitForFunction(() => window.release, null, { timeout: 25000 }); await p.waitForTimeout(16000);
      await p.evaluate(() => FeedbackKit.retryNow()); await p.evaluate(() => release()); await p.waitForTimeout(800);
      await p.evaluate(() => FeedbackKit.retryNow()); await p.waitForTimeout(300);
      const r = await p.evaluate(async () => { const n = await T.notes(); return [n.length, files.size, uploads, FeedbackKit.queued().length, !!(n[0] && n[0].pictureId && files.has(n[0].pictureId))]; });
      test('R-V1 real 15 s time limit, retry, late upload: one note, one file and it is the one in use, nothing waiting', r[0] === 1 && r[1] === 1 && r[3] === 0 && r[4], r); await p.close(); }
    // R-V2 / R-V3: picture can be neither uploaded nor kept on the device
    { const q = await page();
      await q.evaluate(() => { window.failUpload = true; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('feedbackkit-pics-')) throw Error('full'); set.call(this, k, v); }; });
      await save(q); await q.waitForFunction(() => window.uploads > 0); await q.waitForTimeout(400);
      const shown = await q.evaluate(() => document.querySelector('#fk-box') ? document.querySelector('#fk-box').innerText : '(panel closed)');
      const n = await q.evaluate(async () => { const l = await T.notes(); return l[0] ? [l[0].pictureStatus, l[0].revision] : [null, null]; });
      test('R-V2 the loss is recorded in a change of its own (status says lost, revision raised)', /lost/.test(n[0] || '') && n[1] > 1, n);
      test('R-V3 the owner is warned before the panel closes', /lost|picture failed|couldn.t save.*picture/i.test(shown) && shown !== '(panel closed)', shown.slice(0, 120));
      await q.close(); }
    }
    // R-V4: the developer AI has moved the note on; an old copy waiting on the device is retried
    { const p = await page(); await save(p); await closed(p);
      await p.evaluate(async () => { const n = (await T.notes())[0]; await T.change(n.id, { status: 'done' }); T.enqueue(Object.assign({}, n, { note: 'Old', revision: 1, status: 'waiting' })); });
      await p.evaluate(() => FeedbackKit.retryNow());
      const r = await p.evaluate(async () => { const n = (await T.notes())[0]; return [n.status, n.note, FeedbackKit.queued().length, (n.__conflict || []).map(c => c.state.note)]; });
      test('R-V4 the newer status and words stay current; the old copy is kept as a second version (shown to choose from), never written over the new one; nothing waiting', r[0] === 'done' && r[1] === 'Sample' && r[2] === 0 && r[3].includes('Old'), r); await p.close(); }
    // R-V5: the deletion itself can't be confirmed: the waiting copy is kept and the note stays
    { const p = await page(); await save(p); await closed(p);
      await p.evaluate(async () => { T.enqueue((await T.notes())[0]); window.ignoreDelWrite = true; window.ignoreDelete = true; });
      await list(p); await p.click('#fk-saved .fk-open'); await p.click('#fk-note-view button:text-is("Delete")'); await p.locator('button:text-is("Delete")').last().click(); await p.waitForTimeout(600);
      const r = await p.evaluate(async () => [FeedbackKit.queued().length, (await T.notes()).length, [...document.querySelectorAll('#fk-note-view .fk-msg, #fk-box .fk-msg')].map(e => e.textContent).join(' | ')]);
      test('R-V5 a deletion that can\'t be confirmed keeps the waiting copy and the note, and says nothing was removed', r[0] === 1 && r[1] === 1 && /couldn.t be deleted|Nothing was removed/.test(r[2]), r); await p.close(); }
    if (NEWK) console.log('N/A  R-V5b — deleting destroys nothing, so there are no records left to remove (owner decision, S-38)');
    else {
    // R-V5b: the deletion is confirmed but the stored records can't be removed yet: told apart from a full deletion
    { const p = await page(); await save(p); await closed(p);
      await p.evaluate(() => { window.ignoreDelete = true; });
      await list(p); await p.click('#fk-saved .fk-open'); await p.click('#fk-note-view button:text-is("Delete")'); await p.locator('button:text-is("Delete")').last().click(); await p.waitForTimeout(600);
      const r = await p.evaluate(async () => [(await T.notes()).length, document.querySelector('#fk-saved').innerText.slice(-220)]);
      test('R-V5b deletion confirmed but records still to remove: note hidden and the message says what is outstanding', r[0] === 0 && /couldn.t be removed yet|still need|still has/.test(r[1]) && !/^Deleted\.$/m.test(r[1]), r); await p.close(); }
    }
    // R-V6 / R-V7: a permanent refusal is tried once and shown in the open list straight away
    { const s = await page(); await save(s); await closed(s);
      await s.evaluate(async () => { const n = (await T.notes())[0]; records.clear(); T.enqueue(Object.assign({}, n, { id: 'nrefused000001' })); window.refuse = true; window.attempts = 0; });
      await list(s); await s.evaluate(() => FeedbackKit.retryNow()); const a1 = await s.evaluate(() => attempts); await s.evaluate(() => FeedbackKit.retryNow()); await s.waitForTimeout(300);
      const r = await s.evaluate(() => [attempts, document.querySelector('#fk-saved').innerText.slice(0, 260)]);
      test('R-V6 a permanent refusal is tried once (no further attempts on the next retry)', a1 >= 1 && r[0] === a1, [a1, r[0]]);
      test('R-V7 the open list shows the refusal without reopening', /couldn.t save/i.test(r[1]), r[1].slice(0, 160));
      // R-V8: another device deletes that note: the refused copy disappears from the list
      await s.evaluate(async () => { window.refuse = false; await T.deleteElsewhere('nrefused000001'); });
      await s.click('#fk-saved button:text-is("Back")'); await s.click('text=Saved notes'); await s.waitForSelector('#fk-saved');
      test('R-V8 a deletion from another device also hides a refused copy waiting here', await s.locator('#fk-saved .fk-open').count() === 0, await s.locator('#fk-saved .fk-open').count());
      await s.close(); }
    // R-V9: a refusal the device can't record is still not retried
    { const t = await page();
      await t.evaluate(() => { window.refuse = true; T.enqueue({ id: 'ntest', revision: 1, note: 'x', created: '2026-01-01T00:00:00+00:00', waypoint: { screen: 'x' }, status: 'waiting', history: [] }); window.attempts = 0;
        const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('feedbackkit-q') && v.includes('"failed"')) throw Error('full'); set.call(this, k, v); }; });
      await t.evaluate(() => FeedbackKit.retryNow()); const a1 = await t.evaluate(() => attempts); await t.evaluate(() => FeedbackKit.retryNow());
      const a2 = await t.evaluate(() => attempts);
      test('R-V9 with the device too full to record the refusal, it is still not retried', a1 >= 1 && a2 === a1, [a1, a2]); await t.close(); }
    // R-V10: clearing old finished notes reports a picture still to remove
    { const u = await page(); await save(u); await closed(u);
      await u.evaluate(async () => { const n = (await T.notes())[0]; await T.change(n.id, { status: 'done', history: [{ field: 'status', new: 'done', date: '2020-01-01' }] }); window.keepFiles = true; });
      await list(u); await u.click('#fk-saved button:has-text("finished notes older")'); await u.locator('button:text-is("Clear")').last().click(); await u.waitForTimeout(600);
      const r = await u.evaluate(() => [files.size, [...document.querySelectorAll('#fk-saved .fk-msg')].map(e => e.textContent).join(' | ')]);
      const listed = await u.evaluate(async () => (await T.notes()).length);
      test(NEWK ? 'R-V10 bulk clear hides the old finished note, says so, and destroys nothing' : 'R-V10 bulk clear: if a picture is left, the result message says so',
        NEWK ? (/Cleared 1 notes\./.test(r[1]) && listed === 0 && await u.evaluate(() => [...records.keys()].some(k => k.includes('/chg-')))) : (r[0] === 0 || /picture|stored record/.test(r[1])), r.concat([listed])); await u.close(); }
    // R-V11: an old-format waiting list is moved and saved
    { const m = await page();
      await m.evaluate(() => localStorage.setItem('feedbackkit-queue-felt-castle-siege', JSON.stringify(['one', 'two'].map(id => ({ appId: 'felt-castle-siege', note: { id: 'n' + id, revision: 1, note: id, created: '2026-01-01T00:00:00+00:00', waypoint: { screen: 'x' }, status: 'waiting', history: [] } })))));
      await m.reload(); await m.waitForSelector('#fk-btn'); await m.evaluate(() => FeedbackKit.retryNow()); await m.waitForTimeout(300);
      const r = await m.evaluate(async () => [(await T.notes()).length, FeedbackKit.queued().length]);
      test('R-V11 an old-format waiting list is moved and both notes saved; nothing left waiting', r[0] === 2 && r[1] === 0, r); await m.close(); }
    // R-V12: two tabs start from the same list
    { const ctx = await b.newContext(), tabs = await Promise.all([ctx.newPage(), ctx.newPage()]);
      for (const tab of tabs) { await tab.goto(url); await tab.waitForSelector('#fk-btn'); }
      await tabs[1].evaluate(() => { const get = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (k === 'feedbackkit-notes-felt-castle-siege') return null; return get.call(this, k); }; });
      for (const [i, tab] of tabs.entries()) { await save(tab, 'Tab ' + (i + 1)); await closed(tab); }   // one after the other, as in ChatGPT's test
      const count = await tabs[0].evaluate(async () => (await FeedbackKit.notes()).length);
      test('R-V12 two tabs starting from the same list keep both notes', count === 2, count); await ctx.close(); }
  } finally { await b.close(); }
  console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
