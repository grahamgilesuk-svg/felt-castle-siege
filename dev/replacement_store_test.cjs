// Replacement store tests for ChatGPT's layout-dependent checks (assessment v1.1 section 10, R-S1 to R-S20).
// Each repeats ChatGPT's scenario and checks the outcome through the store's own interface
// (list, save, change, remove, retry, usage), which is the same in kit 0.3 and 0.4, so the same test
// runs against old and new code. Shared world modelled on ChatGPT's safe-saving-store.cjs: one store,
// a shared lease clock, last save wins, a 25,000-record limit counted across everything stored.
// Run from the repository root:  node dev/replacement_store_test.cjs
'use strict';
const vm = require('node:vm'), fs = require('node:fs');
const K = 'dev/feedback-kit/';
const NEW = fs.readFileSync(K + 'platform-claude.js', 'utf8').includes('FeedbackKitRevStore');
const tick = () => new Promise(r => setImmediate(r)), wait = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (label, pass, data) => { console.log((pass ? 'PASS ' : 'FAIL ') + label + ' ' + JSON.stringify(data)); if (!pass) fails++; };
const result = p => p.then(() => 'ok', e => e.code || e.message);
const pic = 'data:image/jpeg;base64,/9j/AA==';
function memory() { const map = new Map(); return { map, get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }; }
function load(name, ctx) {
  vm.createContext(ctx);
  if (NEW) for (const f of ['revlog.js', 'store-revlog.js']) vm.runInContext(fs.readFileSync(K + f, 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(K + 'platform-' + name + '.js', 'utf8'), ctx);
}
function world() {
  const w = { docs: new Map(), files: new Set(), leases: new Map(), time: 0, count: 0, replaced: 0, max: 25000 };
  const snap = v => ({ exists: v !== undefined, data: () => v === undefined ? undefined : structuredClone(v) });
  const assets = { list: async () => ({ assets: [...w.files].map(id => ({ id })), usage: { bytes: 0, maxBytes: 1e8, files: w.files.size, maxFiles: 1000 } }),
    upload: async () => { const id = 'file' + ++w.count; if (w.upload) await w.upload(id); w.files.add(id); return { id }; },
    delete: async id => { if (w.fileFail) throw { code: 'unavailable' }; return { deleted: w.files.delete(id) }; } };
  w.device = async (opts = {}) => {
    const local = opts.local || memory(); let holder;
    const db = {
      collection: (c) => ({ get: async () => ({ docs: [...w.docs.entries()].filter(([k]) => k.startsWith(c + '/') && k.slice(c.length + 1).indexOf('/') < 0).map(([, v]) => snap(v)), metadata: { fromCache: !!w.cached } }) }),
      doc: k => {
        const write = async (op, v) => {
          if (w.before) await w.before(k, op, v);
          if (w.failPut && w.failPut(k, op, v)) throw { code: 'unavailable', message: 'offline' };
          if (op === 'delete') return void w.docs.delete(k);
          if (op === 'update' && !w.docs.has(k)) throw { code: 'not_found' };
          if (w.docs.size >= w.max && !w.docs.has(k)) throw { code: 'quota_exceeded' };
          const nv = op === 'update' ? { ...w.docs.get(k), ...v } : v;
          if (w.docs.has(k) && JSON.stringify(w.docs.get(k)) !== JSON.stringify(nv)) w.replaced++;
          w.docs.set(k, structuredClone(nv));
        };
        return { get: async () => snap(w.docs.get(k)), set: v => write('set', v), update: v => write('update', v), delete: () => write('delete'),
          acquire: (w.noLease || opts.noLease) ? undefined : async a => { holder = a.holder; const l = w.leases.get(k); if (w.deny || (l && l.end > w.time && l.holder !== holder)) return { acquired: false }; w.leases.set(k, { holder, end: w.time + a.ttlMs }); return { acquired: true }; } };
      }
    };
    let plugin; const window = { FeedbackKitSettings: { appId: 'test' }, FeedbackKit: { addPlatform: p => plugin = p }, localStorage: local, navigator: {}, crypto: globalThis.crypto,
      claude: { use: async k => ({ db, assets: opts.noAssets ? null : assets }[k] || null) } };
    load('claude', { window, atob, Blob, setTimeout, clearTimeout, console, TextEncoder, crypto: globalThis.crypto, fetch: async () => { throw new Error('no fetch'); }, FileReader: undefined });
    return (await plugin.detect()).store;
  };
  return w;
}
const n0 = { format: '1', id: 'one', revision: 1, note: 'first', status: 'waiting', created: '2026-01-01T00:00:00+00:00', history: [] };
const words = (l) => l.map(n => [n.note, n.status].concat((n.__conflict || []).map(c => [c.state.note, c.state.status]))).flat(3);
// Holds the first write carrying the note's words, whether stored plainly (0.3) or as exact record text (0.4).
const holdFirstNoteWrite = (w, text) => { let resume; w.before = (k, op, v) => { const s = JSON.stringify(v || {}).replace(/\\/g, ''); if (!resume && op === 'set' && s.includes(text)) return new Promise(r => { resume = r; }); }; return () => resume && resume(); };

(async () => {
  console.log('Code under test: ' + (NEW ? 'kit 0.4 (revision records)' : 'kit 0.3 (one record per note)'));
  // R-S1 / R-S2: deletion during an unfinished save, same page and second device after expiry
  for (const other of [false, true]) {
    const w = world(), a = await w.device(), b = other ? await w.device() : a;
    const release = holdFirstNoteWrite(w, 'first');
    const save = result(a.save(n0)); await wait(20);
    if (other) w.time += 16000;
    const listedA = await b.list().catch(() => []);
    const target = listedA.find(n => n.id === 'one') || n0;
    const rm = result(b.remove(target)); await wait(20);
    release(); const out = await Promise.all([save, rm]); await wait(30);
    await b.retryPictures?.(); const after = await b.list(); const afterA = await a.list();
    check('R-S' + (other ? 2 : 1) + ' deletion during an unfinished save' + (other ? ' (second device, after expiry)' : ' (same page)') + ': never listed afterwards',
      !after.some(n => n.id === 'one') && !afterA.some(n => n.id === 'one'), { out, after: after.length, afterA: afterA.length });
  }
  // R-S3: delayed write after the lease expires must not destroy the newer version
  { const w = world(), a = await w.device(), b = await w.device();
    const release = holdFirstNoteWrite(w, '"note":"first"');
    const first = result(a.save(n0)); await wait(20); w.time = 16000;
    await result(b.save({ ...n0, revision: 4, note: 'newer', status: 'done' })); release(); await first; await wait(20);
    const l = await b.list(), wd = words(l);
    check('R-S3 a late save after expiry: the newer words and status are still visible and the late one is kept, nothing lost',
      wd.includes('newer') && wd.includes('done') && wd.includes('first'), wd); }
  // R-S4: no lease at all; two devices change the same note at the same moment
  { const w = world(); w.noLease = true; const a = await w.device(), b = await w.device();
    const s0 = await result(a.save(n0)); const base = (await a.list())[0];
    let out = ['not saved'], l = [];
    if (base) { out = await Promise.all([result(a.change(base, { reply: 'from A' })), result(b.change(base, { reply: 'from B' }))]); l = await a.list(); }
    const rep = l.map(n => [n.reply].concat((n.__conflict || []).map(c => c.state.reply))).flat();
    const keptBoth = rep.includes('from A') && rep.includes('from B'), oneRefusedOtherKept = out.filter(x => x === 'ok').length === 1 && (rep.includes('from A') || rep.includes('from B'));
    check('R-S4 without a lease, competing changes are both kept or one is refused with the other kept; none silently lost',
      s0 === 'ok' && (keptBoth || oneRefusedOtherKept), { s0, out, rep }); }
  // R-S5: saving never waits for a lease
  { const w = world(); w.deny = true; const a = await w.device(); const t0 = Date.now();
    const out = await result(a.save(n0)), took = Date.now() - t0, l = await a.list();
    check('R-S5 a busy lease does not delay or block saving', out === 'ok' && took < 1000 && l.length === 1, { out, took }); }
  // R-S6: a writer outside the kit changes a stored record directly (finding 21 stays open; this checks detection)
  { const w = world(), a = await w.device(); await a.save(n0); let v = (await a.list())[0]; await result(a.change(v, { reply: 'owner edit' }));
    const keys = [...w.docs.keys()].filter(k => NEW ? k.includes('/chg-') : k === 'devnotes/one');
    const target = keys[0], orig = JSON.stringify(w.docs.get(target));
    if (NEW) { const d = w.docs.get(target); w.docs.set(target, { n: d.n, t: d.t.replace('first', 'rewritten by another writer') }); }
    else { const d = w.docs.get(target); d.reply = ''; d.note = 'rewritten by another writer'; }
    const l = await a.list(), shown = l.map(x => x.note + '|' + x.reply);
    check('R-S6 a record changed directly by another writer is detected: the altered note is not shown as normal, and nothing is removed',
      !shown.some(s => /rewritten by another writer/.test(s)) && w.docs.has(target), { shown, unchangedElsewhere: orig.length > 0 }); }
  // Kit 0.5 keeps each picture inside its own version's record and never destroys anything when deleting (S-38).
  // R-S7 to R-S12 and R-S14 tested separate picture files, uploads and their removal, which no longer exist.
  if (NEW) {
    console.log('N/A  R-S7 to R-S12, R-S14 — separate picture files no longer exist (owner decision, S-38); replaced by R-P1 to R-P3');
    // R-P1: the picture is stored exactly, inside the note, and comes back unchanged
    { const w = world(), a = await w.device(); const picture = 'data:image/jpeg;base64,' + Buffer.from('made-up picture bytes').toString('base64');
      await a.save({ ...n0, picture, pictureStatus: 'captured' }); const v = (await (await w.device()).list())[0] || {};
      check('R-P1 the picture is kept exactly, inside its note, and read back unchanged on another device', v.picture === picture, { same: v.picture === picture }); }
    // R-P2: two devices save the same words with different pictures: both versions, each with its own picture
    { const w = world(), a = await w.device(), b = await w.device();
      await a.save({ ...n0, picture: 'data:image/jpeg;base64,AA==' }); const out = await result(b.save({ ...n0, picture: 'data:image/jpeg;base64,AQ==' }));
      const l = await a.list(), pics = l.flatMap(n => [n.picture].concat((n.__conflict || []).map(c => c.state.picture)));
      check('R-P2 same words, different pictures: kept as two versions, each with its own picture', out === 'ok' && pics.includes('data:image/jpeg;base64,AA==') && pics.includes('data:image/jpeg;base64,AQ=='), { out, pics: [...new Set(pics)] }); }
    // R-P3: deleting hides the note and destroys nothing, its picture included
    { const w = world(), a = await w.device(); await a.save({ ...n0, picture: 'data:image/jpeg;base64,AA==' });
      const before = w.docs.size, v = (await a.list())[0]; const out = await result(a.remove(v));
      const stillStored = [...w.docs.values()].some(d => d.t && d.t.includes('AA=='));
      check('R-P3 deleting hides the note but destroys nothing, its picture included', out === 'ok' && !(await a.list()).length && stillStored && w.docs.size === before + 1, { out, stillStored, records: [before, w.docs.size] }); }
  }
  // R-S13: no write by the kit replaces an existing record with different contents
  { const w = world(), a = await w.device(), b = await w.device();
    await a.save({ ...n0, picture: pic, pictureStatus: 'captured' }); await a.retryPictures?.();
    let v = (await a.list())[0]; await result(a.change(v, { reply: 'one' }));
    v = (await b.list())[0]; await result(b.change(v, { reply: 'two' })); v = (await a.list())[0]; await result(a.remove(v)); await a.retryPictures?.();
    check('R-S13 across save, picture, two changes and delete, no record was replaced with different contents', w.replaced === 0, { replaced: w.replaced }); }
  if (!NEW) {
  // R-S14: deleting on a device without picture access is reported as partly done
  { const w = world(), a = await w.device(); await a.save({ ...n0, picture: pic, pictureStatus: 'captured' }); await a.retryPictures?.();
    const b = await w.device({ noAssets: true }); const v = (await b.list())[0]; const out = v ? await result(b.remove(v)) : 'note not listed';
    check('R-S14 delete without picture access: reported as partly done, picture kept until its removal is confirmed', !!v && out === 'partial' && w.files.size === 1, { listed: !!v, out, files: w.files.size }); }
  }
  // R-S15: the storage warning counts every kind of record
  { const w = world(), a = await w.device(); await a.save(n0);
    for (let i = 0; i < 24990; i++) w.docs.set(NEW ? 'devnotes/rec/r/del-x' + i + '-y' : 'devnotes/del-' + i, NEW ? { n: 'del-x' + i + '-y', t: '{}' } : { deletedMarker: true, id: String(i) });
    const line = await a.usage();
    check('R-S15 near the limit, the warning counts every kind of record', /nearly full/.test(line), line.slice(0, 90)); }
  // R-S16: deleting a note with several records at full storage
  { const w = world(), a = await w.device(); await a.save(n0); let v = (await a.list())[0]; await a.change(v, { reply: 'x' });
    for (let i = 0; w.docs.size < w.max; i++) w.docs.set('other/f' + i, { x: 1 });
    v = (await a.list())[0]; const out = await result(a.remove(v));
    check('R-S16 at completely full storage, a note can still be deleted and nothing else is lost', out === 'ok' && !(await a.list()).length, { out }); }
  // R-S16b: completely full and no space kept for this note: refused safely
  { const w = world(), a = await w.device(); await a.save(n0);
    if (NEW) for (const k of [...w.docs.keys()]) if (k.includes('/ph-')) w.docs.delete(k);
    for (let i = 0; w.docs.size < w.max; i++) w.docs.set('other/f' + i, { x: 1 });
    const v = (await a.list())[0]; const out = await result(a.remove(v)); const still = (await a.list()).some(n => n.id === 'one');
    check('R-S16b completely full with no space kept: either deleted, or refused with the note intact (a safe refusal, reported apart from R-S16)', out === 'ok' ? !still : still, { out, still }); }
  // Browser store: R-S17 two windows from the same start, R-S18 deletion record refused, R-S19/20 moving old data
  { const m = memory(); const open = async () => { let pl; const window = { FeedbackKitSettings: { appId: 'test' }, FeedbackKit: { addPlatform: p => pl = p }, localStorage: m, navigator: {}, crypto: globalThis.crypto };
      load('browser', { window, Blob, setTimeout, clearTimeout, console, TextEncoder, crypto: globalThis.crypto, document: {}, URL: {} }); return (await pl.detect()).store; };
    const a = await open(), b = await open();
    const set = m.setItem; let held = null;
    m.setItem = (k, v) => { if (!held && /"first"/.test(v)) { held = () => set(k, v); return; } set(k, v); };
    await result(a.save(n0)); await result(b.save({ ...n0, id: 'two', note: 'second' })); m.setItem = set; if (held) held();
    const ids = (await a.list()).map(n => n.id).sort();
    check('R-S17 two windows saving from the same starting point keep both notes', ids.join() === 'one,two', ids);
    m.setItem = (k, v) => { if (/^feedbackkit-(rec-test-del-|del)/.test(k)) throw new Error('full'); set(k, v); };
    const v = (await a.list()).find(n => n.id === 'two'); const out = await result(a.remove(v)); m.setItem = set;
    check('R-S18 if the deletion record can\'t be written, deletion is refused and the note intact', out !== 'ok' && (await a.list()).some(n => n.id === 'two'), out); }
  if (NEW) console.log('N/A  R-S19, R-S20 — notes in older formats are not moved across; the test copies start fresh (owner decision, S-38)');
  else {
  for (const blocked of [false, true]) {
    const m = memory(); m.setItem('feedbackkit-notes-test', JSON.stringify([n0, { ...n0, id: 'two', note: 'second' }])); m.setItem('feedbackkit-deleted-test', JSON.stringify([{ id: 'three' }]));
    const set = m.setItem; if (blocked) m.setItem = (k, v) => { if (/second/.test(v) && !/^feedbackkit-notes-test$/.test(k)) throw new Error('full'); set(k, v); };
    let pl; const window = { FeedbackKitSettings: { appId: 'test' }, FeedbackKit: { addPlatform: p => pl = p }, localStorage: m, navigator: {}, crypto: globalThis.crypto };
    load('browser', { window, Blob, setTimeout, clearTimeout, console, TextEncoder, crypto: globalThis.crypto, document: {}, URL: {} });
    const st = (await pl.detect()).store; await st.list(); await wait(50);
    const ids = (await st.list()).map(n => n.id).sort(), del = await st.isDeleted('three'), oldKept = m.getItem('feedbackkit-notes-test') !== null && m.getItem('feedbackkit-deleted-test') !== null;
    const revived = await result(st.save({ ...n0, id: 'three', note: 'an old deleted note' })); const stillGone = !(await st.list()).some(n => n.id === 'three');
    check('R-S' + (blocked ? 20 : 19) + ' moving old notes' + (blocked ? ' with one write blocked part-way' : '') + ': every note still shown, nothing hidden, old data kept, and the old deletion still counts (a late save can\'t bring it back)',
      ids.join() === 'one,two' && oldKept && del === true && stillGone, { ids, oldKept, deletedThree: del, revived, stillGone });
  }
  }
  console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
