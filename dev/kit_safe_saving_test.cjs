// Breaking tests for safe saving (R-028 findings 18 to 25, D-113). Each one failed on kit 0.3 before the rebuild.
// Usage: CHROMIUM_PATH=/path/to/chrome node dev/kit_safe_saving_test.cjs
'use strict';
const path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const GAME = 'file://' + path.join(__dirname, 'felt_castle_siege_dev.html');
const mock = (opts) => `
(() => {
  const o = ${JSON.stringify(opts || {})};
  if (o.timeout) { let s; Object.defineProperty(window, 'FeedbackKitSettings', { configurable: true, get: () => s, set: (v) => { s = Object.assign(v, { saveTimeoutMs: o.timeout }); } }); }
  const docs = new Map(), blobs = new Map(), leases = new Map(); let n = 0;
  const flags = { refuseLease: false, noAcquire: false, setDelay: 0, failUpload: false, failAssetDelete: false, uploads: 0 };
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const snap = (v) => ({ exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)) });
  const db = {
    doc: (p) => {
      const d = { set: async (v) => { if (flags.setDelay) await wait(flags.setDelay); docs.set(p, JSON.parse(JSON.stringify(v))); },
        update: async (v) => { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); },
        get: async () => snap(docs.get(p)), delete: async () => { docs.delete(p); } };
      if (!flags.noAcquire) d.acquire = async (a) => { const cur = leases.get(p); if (flags.refuseLease || (cur && cur.holder !== a.holder && cur.until > Date.now())) return { acquired: false }; leases.set(p, { holder: a.holder, until: Date.now() + a.ttlMs }); return { acquired: true }; };
      return d;
    },
    collection: (c) => ({ get: async () => ({ docs: [...docs.entries()].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => snap(v)) }) })
  };
  const assets = { upload: async (b) => { flags.uploads++; if (flags.failUpload) throw { code: flags.failUpload, message: 'refused' }; const id = 'a' + (++n); blobs.set(id, b); return { id, url: '/_blob/' + id }; },
    delete: async (id) => { if (flags.failAssetDelete) throw { code: 'unavailable', message: 'offline' }; return { deleted: blobs.delete(id) }; },
    list: async () => ({ assets: [], usage: { bytes: 0, maxBytes: 1, files: blobs.size, maxFiles: 1000 } }) };
  window.__mock = { docs, blobs, leases, flags };
  window.claude = { use: (name) => Promise.resolve({ db, assets, downloads: { save: async () => ({ status: 'saved' }) }, user: { isOwner: async () => true }, sample: null }[name] || null) };
})();`;
let fails = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
const stored = (p) => p.evaluate(() => [...__mock.docs.values()].filter(v => !v.deletedMarker));
async function open(b, opts) {
  const p = await b.newPage(); p.__errs = []; p.on('pageerror', e => p.__errs.push(e.message));
  await p.addInitScript(mock(opts)); await p.goto(GAME); await p.waitForSelector('#fk-btn'); return p;
}
async function closeAll(p) { for (let i = 0; i < 3 && await p.locator('#fk-panel').count(); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(150); const c = p.locator('#fk-box > button:has-text("Close")'); if (await c.count()) await c.click().catch(() => {}); } }
async function save(p, words, wait = true) {
  await closeAll(p);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.fill('#fk-note', words);
  await p.click('#fk-box > button:has-text("Save note")');
  if (wait) await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 8000 });
}
async function openNote(p, words) {
  await closeAll(p);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  await p.locator('#fk-saved .fk-open', { hasText: words }).click(); await p.waitForSelector('#fk-note-view');
}
async function del(p, words) {
  await openNote(p, words);
  const before = await p.locator('button:text-is("Delete")').count();
  await p.click('#fk-note-view button:text-is("Delete")');
  await p.waitForFunction((n) => [...document.querySelectorAll('button')].filter(x => x.textContent === 'Delete').length > n, before);   // the confirm button is really there
  await p.click('button:text-is("Delete") >> nth=-1');
}
const queueIt = (p, note) => p.evaluate((n) => localStorage.setItem('feedbackkit-q-felt-castle-siege-' + n.id, JSON.stringify({ appId: 'felt-castle-siege', queued: 'x', note: n })), note);

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined) });

  // 1. Finding 18: an old queued copy must never overwrite a newer note.
  let p = await open(b);
  await save(p, 'First words.');
  let n = (await stored(p))[0];
  await p.evaluate((id) => { const v = __mock.docs.get('devnotes/' + id); v.note = 'Newer words.'; v.revision = 4; }, n.id);
  const stale = JSON.parse(JSON.stringify(n)); stale.note = 'Old queued words.'; stale.revision = 1; delete stale.pictureId;
  await queueIt(p, stale);
  await p.evaluate(() => FeedbackKit.retryNow());
  let now = await p.evaluate((id) => __mock.docs.get('devnotes/' + id), n.id);
  ok('An old queued copy (revision 1) does not overwrite the stored note (revision 4)', now.note === 'Newer words.' && now.revision === 4, now.note + ' r' + now.revision);
  ok('...and the old copy leaves the device queue', (await p.evaluate(() => FeedbackKit.queued().length)) === 0);
  ok('...and no second picture was uploaded for it', (await p.evaluate(() => __mock.blobs.size)) === 1, 'pictures ' + (await p.evaluate(() => __mock.blobs.size)));

  // 2. Finding 19: deleting on this page while a save is still under way must not bring the note back.
  await p.evaluate(() => { __mock.flags.setDelay = 1500; });
  const q2 = JSON.parse(JSON.stringify(n)); q2.id = 'nqueued00000001'; q2.note = 'Queued and slow.'; q2.revision = 1; delete q2.pictureId;
  await queueIt(p, q2);
  p.evaluate(() => FeedbackKit.retryNow());                                        // not awaited: the save is in flight
  await p.waitForTimeout(200);
  await del(p, 'Queued and slow.');
  await p.waitForTimeout(2500); await p.evaluate(() => { __mock.flags.setDelay = 0; }); await p.evaluate(() => FeedbackKit.retryNow());
  now = await p.evaluate(() => ({ back: __mock.docs.has('devnotes/nqueued00000001'), marker: __mock.docs.has('devnotes/del-nqueued00000001'), queued: FeedbackKit.queued(), said: ((document.getElementById('fk-box') || {}).textContent || '').match(/(Deleted\.|couldn.t be deleted[^.]*)/g) }));
  ok('Deleting during an unfinished save: the owner is told "Deleted." and the note stays deleted, marker kept, not queued', !now.back && now.marker && now.queued.length === 0 && (now.said || []).indexOf('Deleted.') >= 0, JSON.stringify(now));

  // 3. Finding 19, other device: a deletion made under another device's lease wins over our late save.
  const q3 = JSON.parse(JSON.stringify(n)); q3.id = 'notherdevice001'; q3.note = 'Deleted on the iPad.'; q3.revision = 1; delete q3.pictureId;
  await queueIt(p, q3);
  await p.evaluate(() => { __mock.leases.set('devnotes/notherdevice001', { holder: 'ipad', until: Date.now() + 1200 }); setTimeout(() => __mock.docs.set('devnotes/del-notherdevice001', { deletedMarker: true, id: 'notherdevice001' }), 300); });
  await p.evaluate(() => FeedbackKit.retryNow());
  now = await p.evaluate(() => ({ back: __mock.docs.has('devnotes/notherdevice001'), queued: FeedbackKit.queued() }));
  ok('A note deleted on another device while we waited for its lease is not saved again', !now.back && now.queued.length === 0, JSON.stringify(now));

  // 4. Finding 20: no lease, no write.
  await p.evaluate(() => { __mock.flags.refuseLease = true; });
  await save(p, 'Busy everywhere.', false); await p.waitForTimeout(6000);
  now = await p.evaluate(() => ({ written: [...__mock.docs.values()].some(v => v.note === 'Busy everywhere.'), queued: FeedbackKit.queued().length }));
  ok('Lease refused: nothing is written and the note waits on the device to try again', !now.written && now.queued === 1, JSON.stringify(now));
  await p.evaluate(() => { __mock.flags.refuseLease = false; }); await p.evaluate(() => FeedbackKit.retryNow());
  now = await p.evaluate(() => ({ written: [...__mock.docs.values()].some(v => v.note === 'Busy everywhere.'), queued: FeedbackKit.queued().length }));
  ok('...and it saves once the lease is free', now.written && now.queued === 0, JSON.stringify(now));
  ok('No page errors (first page)', p.__errs.length === 0, p.__errs.join('; '));
  await p.close();

  // 5. Finding 20: a store without a lease is refused, never written to unguarded.
  p = await open(b); await p.evaluate(() => { __mock.flags.noAcquire = true; });
  await save(p, 'No lease offered.', false); await p.waitForTimeout(800);
  now = await p.evaluate(() => ({ written: __mock.docs.size, box: document.getElementById('fk-box') && document.getElementById('fk-box').textContent }));
  ok('Store with no lease: nothing written, and the owner is told', now.written === 0 && /Notes can.t be saved safely in this copy/.test(now.box || '') && !/try again in a moment/.test(now.box || ''), (now.box || '').match(/Notes can.t[^.]*\./) + '');
  await p.close();

  // 6. Finding 23: a picture that can't be uploaded or kept on the device is reported as lost.
  p = await open(b);
  await p.evaluate(() => { __mock.flags.failUpload = 'unavailable'; const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.indexOf('feedbackkit-pics-') === 0) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
  await save(p, 'Picture nowhere to go.'); await p.waitForTimeout(300);
  n = (await stored(p))[0];
  ok('Upload failed and the device copy could not be kept: status says the picture was lost', /picture lost/.test(n.pictureStatus), n.pictureStatus);
  ok('...and the change raised the revision', n.revision >= 2, 'r' + n.revision);
  await p.close();

  // 7. Finding 24: a deletion that only partly works is reported, and finished later.
  p = await open(b);
  await save(p, 'Picture refuses to go.');
  await p.evaluate(() => { __mock.flags.failAssetDelete = true; });
  await del(p, 'Picture refuses to go.'); await p.waitForTimeout(500);
  const msg = await p.textContent('#fk-saved');
  now = await p.evaluate(() => ({ notes: [...__mock.docs.values()].filter(v => !v.deletedMarker).length, blobs: __mock.blobs.size, pending: [...__mock.docs.values()].filter(v => v.deletedMarker && v.pendingPicture).length }));
  ok('Picture could not be removed: the owner is told, not given a plain "Deleted"', /The note was deleted, but its picture couldn.t be removed yet/.test(msg), (msg.match(/The note was deleted[^.]*\./) || ['(message missing)'])[0]);
  ok('...the note itself is gone and the marker remembers the picture', now.notes === 0 && now.blobs === 1 && now.pending === 1, JSON.stringify(now));
  await p.evaluate(async () => { __mock.flags.failAssetDelete = false; await FeedbackKit.retryNow(); });
  now = await p.evaluate(() => ({ blobs: __mock.blobs.size, pending: [...__mock.docs.values()].filter(v => v.deletedMarker && v.pendingPicture).length }));
  ok('...and the next retry removes the picture', now.blobs === 0 && now.pending === 0, JSON.stringify(now));
  await p.close();

  // 8. Finding 22: a save that times out but completes late must not leave two pictures.
  p = await open(b, { timeout: 400 });
  await p.evaluate(() => { __mock.flags.setDelay = 1200; });
  await save(p, 'Slow but sure.', false); await p.waitForTimeout(2000);
  ok('Slow save: the owner is told it is waiting to save', /Waiting to save/.test(await p.textContent('#fk-box')));
  await closeAll(p);
  await p.evaluate(() => { __mock.flags.setDelay = 0; }); await p.evaluate(() => FeedbackKit.retryNow()); await p.waitForTimeout(300);
  now = await p.evaluate(() => ({ notes: [...__mock.docs.values()].filter(v => v.note === 'Slow but sure.').length, blobs: __mock.blobs.size, queued: FeedbackKit.queued().length, pid: ([...__mock.docs.values()].find(v => v.note === 'Slow but sure.') || {}).pictureId }));
  ok('Timed-out save that lands late, then retried: one note, one picture, nothing left queued', now.notes === 1 && now.blobs === 1 && now.queued === 0 && !!now.pid, JSON.stringify(now));
  await p.close();

  // 9. Finding 25 (browser store): two windows saving at once keep both notes.
  const ctx = await b.newContext();
  const w1 = await ctx.newPage(), w2 = await ctx.newPage();
  for (const w of [w1, w2]) { await w.goto(GAME); await w.waitForSelector('#fk-btn'); }
  await Promise.all([save(w1, 'Window one.'), save(w2, 'Window two.')]);
  const both = await w1.evaluate(async () => (await FeedbackKit.notes()).map(x => x.note).sort());
  ok('Two windows saving at once in the browser store keep both notes', both.join('|') === 'Window one.|Window two.', both.join('|'));
  await w1.evaluate(async () => { const n = (await FeedbackKit.notes()).find(x => x.note === 'Window one.'); localStorage.setItem('feedbackkit-q-felt-castle-siege-' + n.id, JSON.stringify({ appId: 'felt-castle-siege', queued: 'x', note: Object.assign({}, n, { note: 'stale', revision: 0 }) })); await FeedbackKit.retryNow(); });
  const kept = await w2.evaluate(async () => (await FeedbackKit.notes()).map(x => x.note).sort().join('|'));
  ok('...and an older queued copy does not overwrite one of them', kept === 'Window one.|Window two.', kept);
  await ctx.close();

  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
