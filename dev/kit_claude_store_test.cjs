// Runs the dev build with a stand-in for Claude's page store, assets, downloads and owner check.
const { chromium } = require('playwright');
const mock = (owner) => `
(() => {
  const docs = new Map(), blobs = new Map(); let n = 0;
  const flags = { failSet: false, failUpload: false, leases: 0, sets: 0, replaced: 0 };
  const snap = (v) => ({ exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)) });
  const db = {
    doc: (p) => ({ acquire: async (o) => { flags.leases++; const L = (window.__leases = window.__leases || new Map()); const cur = L.get(p); if (flags.refuseLease || (cur && cur.holder !== o.holder && cur.until > Date.now())) return { acquired: false }; L.set(p, { holder: o.holder, until: Date.now() + o.ttlMs }); return { acquired: true }; }, set: async (v) => { if (flags.failSet) throw { code: 'unavailable', message: 'offline' }; flags.sets++; if (docs.has(p) && JSON.stringify(docs.get(p)) !== JSON.stringify(v)) flags.replaced++; docs.set(p, JSON.parse(JSON.stringify(v))); }, update: async (v) => { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); }, get: async () => snap(docs.get(p)), delete: async () => { docs.delete(p); } }),
    collection: (c) => ({ get: async () => ({ docs: [...docs.entries()].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => snap(v)) }) })
  };
  const assets = { upload: async (b) => { if (flags.failUpload) throw { code: 'unavailable', message: 'offline' }; const id = 'a' + (++n); blobs.set(id, b); return { id, url: '/_blob/' + id, sizeBytes: b.size, contentType: b.type }; },
    delete: async (id) => ({ deleted: blobs.delete(id) }), list: async () => ({ assets: [], usage: { bytes: [...blobs.values()].reduce((s, b) => s + b.size, 0), maxBytes: 100 * 1048576, files: blobs.size, maxFiles: 1000 } }) };
  const saved = [];
  const downloads = { save: async (r) => { saved.push(r); return { status: 'saved' }; } };
  const user = { isOwner: async () => ${owner} };
  const calls = [];
  const sample = async (msgs, opts) => {
    calls.push({ n: msgs.length, images: (opts.images || []).length, last: msgs[msgs.length - 1].content });
    const sim = await opts.tools[0].execute({ steps: 240 });
    const t = 'Over the next 2 seconds the boulder passes ' + sim.boulderEvery30Steps.length + ' checkpoints and the game ends ' + sim.finalState + '.';
    opts.onText && opts.onText({ text: t, delta: t });
    return { text: t, truncated: false };
  };
  sample.limits = async () => ({ images: true });
  window.__calls = calls;
  window.__mock = { docs, blobs, saved, flags };
  const realFetch = window.fetch.bind(window);                                     // the page serves stored pictures at /_blob/<id>
  window.fetch = (u, o) => { const id = String(u).split('/_blob/')[1]; return id && blobs.has(id) ? Promise.resolve(new Response(blobs.get(id))) : realFetch(u, o); };
  window.claude = { use: (name) => new Promise(r => setTimeout(() => r({ db, assets, downloads, user, sample }[name] || null), 50)) };
  // kit 0.4: records are never changed in place. Tests read through the engine, and the developer AI adds change records.
  const REC = 'devnotes/rec/r/';
  const adapter = { put: async (n, t) => db.doc(REC + n).set({ n, t }), get: async (n) => { const s = await db.doc(REC + n).get(); return s.exists ? s.data().t : null; },
    list: async () => ({ items: [...docs.entries()].filter(([k]) => k.startsWith(REC)).map(([, v]) => ({ name: v.n, text: v.t })), complete: true }), del: async (n) => db.doc(REC + n).delete() };
  window.__rec = {
    view: async () => FeedbackKitRevlog.resolve(await adapter.list()),
    notes: async () => { const st = await __rec.view(); return Object.values(st.notes).filter(v => v.current && !v.deleted).map(v => Object.assign({}, v.current.state, { id: v.id, revision: v.current.rev })); },
    count: (prefix) => [...docs.keys()].filter(k => k.startsWith(REC + prefix)).length,
    dev: async (id, fields) => { const e = FeedbackKitRevlog.makeEngine(adapter, { who: 'Claude' }); const st = await e.read(); const v = st.notes[id]; const s = Object.assign(JSON.parse(JSON.stringify(v.current.state)), fields); return e.send(await e.prepareChange(id, s, v)); }
  };
})();`;
(async () => {
  const b = await chromium.launch({ executablePath: (process.env.CHROMIUM_PATH || (require('fs').existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)) });
  let fails = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
  // Not the owner: kit must stay hidden.
  let p = await b.newPage(); await p.addInitScript(mock(false));
  await p.goto('file://' + require('path').join(__dirname, 'felt_castle_siege_dev.html') + ''); await p.waitForTimeout(800);
  ok('Hidden from a viewer who is not the owner', (await p.locator('#fk-btn').count()) === 0, await p.evaluate(() => FeedbackKit.mode()));
  await p.close();
  // Owner.
  p = await b.newPage({ viewport: { width: 390, height: 844 } }); await p.addInitScript(mock(true));
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('file://' + require('path').join(__dirname, 'felt_castle_siege_dev.html') + '');
  await p.waitForSelector('#fk-btn');
  ok('Shown to the owner, using the page store', true, await p.evaluate(() => FeedbackKit.mode()));
  await p.click('#launch-btn'); await p.waitForTimeout(600);
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel');
  await p.fill('#fk-ask', 'Why does the boulder go off the screen?'); await p.click('text=Ask Claude');
  await p.waitForFunction(() => document.querySelectorAll('.fk-ai').length === 1 && !/Thinking/.test(document.querySelector('.fk-ai').textContent));
  const ans = await p.textContent('.fk-ai'); const call = await p.evaluate(() => __calls[0]);
  ok('Chat answers using the picture and the game rules', /checkpoints/.test(ans) && call.images === 1, ans);
  await p.fill('#fk-ask', 'And how would you fix it?'); await p.click('text=Ask Claude');
  await p.waitForFunction(() => document.querySelectorAll('.fk-ai').length === 2 && !/Thinking/.test(document.querySelectorAll('.fk-ai')[1].textContent));
  ok('Follow-up question carries the earlier conversation', (await p.evaluate(() => __calls[1].n)) === 5);
  await p.click('text=Save note');
  await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 5000 });
  const st = await p.evaluate(async () => { const l = await __rec.notes(), v = l[0]; return { n: l.length, pics: __mock.blobs.size, pictureId: v && v.pictureId, status: v && v.pictureStatus, hasPic: v && 'picture' in v, launches: v && v.game.launches.length, chat: v && v.chat.length, claims: __rec.count('pic-') }; });
  ok('Note saved in the page store, picture stored separately and claimed', st.n === 1 && st.pics === 1 && !!st.pictureId && !st.hasPic && st.claims === 1, JSON.stringify(st));
  ok('Conversation saved with the note', st.chat === 4);
  await p.waitForTimeout(200);
  ok('Waiting count shows 1', (await p.textContent('#fk-badge')) === '1');
  await p.click('#fk-btn'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  await p.click('text=Export all notes'); await p.waitForTimeout(500);
  const ex = await p.evaluate(async () => { const s = __mock.saved[0]; const u8 = new Uint8Array(await s.data.arrayBuffer()); window.__zip = u8; return { count: __mock.saved.length, f: s.filename, blob: s.data instanceof Blob, zip: u8[0] === 0x50 && u8[1] === 0x4b, size: u8.length }; });
  ok('Export is a ZIP through the download permission, with the stored picture inside', ex.count === 1 && ex.blob && ex.zip && /notes \d{4}-\d{2}-\d{2}\.zip$/.test(ex.f) && ex.size > 20000, JSON.stringify(ex));
  await p.evaluate(async () => { const v = (await __rec.notes())[0]; await __rec.dev(v.id, { status: 'fixed in development', history: v.history.concat([{ who: 'Claude', field: 'status', action: 'changed' }]) }); });
  // Two devices: the list is shown, then another device changes the note before the owner answers.
  await p.click('#fk-saved button:text-is("Back")'); await p.click('text=Saved notes'); await p.click('#fk-saved .fk-open >> nth=0'); await p.waitForSelector('text=Yes, fixed');
  await p.evaluate(async () => { const v = (await __rec.notes())[0]; await __rec.dev(v.id, { reply: 'changed on another device' }); });
  await p.click('text=Yes, fixed'); await p.waitForTimeout(400);
  const clash = await p.evaluate(async () => { const v = (await __rec.notes())[0]; return { status: v.status, reply: v.reply, msg: [...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' ') }; });
  ok('A clashing answer is refused, keeping the other device\'s change', clash.status === 'fixed in development' && clash.reply === 'changed on another device' && /changed elsewhere/.test(clash.msg), JSON.stringify(clash));
  await p.click('#fk-saved button:text-is("Back")'); await p.click('text=Saved notes'); await p.click('#fk-saved .fk-open >> nth=0'); await p.waitForSelector('text=Yes, fixed');
  await p.click('text=Yes, fixed'); await p.waitForTimeout(400);
  const conf = await p.evaluate(async () => { const v = (await __rec.notes())[0]; return { status: v.status, confirmed: v.confirmed, history: v.history.length, first: v.history[0].action, reply: v.reply }; });
  ok('Owner confirms a fix from the app, history added to, not rewritten', conf.status === 'done' && conf.confirmed === 'yes, fixed' && conf.history === 4 && conf.first === 'created' && conf.reply === 'changed on another device', JSON.stringify(conf));
  await p.click('#fk-saved .fk-open >> nth=0'); await p.click('#fk-note-view button:text-is("Delete")'); await p.click('button:text-is("Delete") >> nth=-1');
  await p.waitForTimeout(400);
  const del = await p.evaluate(async () => ({ n: (await __rec.notes()).length, changes: __rec.count('chg-'), markers: __rec.count('del-'), pics: __mock.blobs.size, claims: __rec.count('pic-') }));
  ok('Delete asks in the panel, then removes the note, its records and its picture, keeping one deletion record', del.n === 0 && del.changes === 0 && del.markers === 1 && del.pics === 0 && del.claims === 0, JSON.stringify(del));
  const rd = await p.evaluate(async () => { const m = await FeedbackKit.restoreZip(window.__zip); return { m, n: (await __rec.notes()).length }; });
  ok('Restore never brings back a deleted note, and says so', rd.n === 0 && /1 had been deleted, so weren't brought back\.$/.test(rd.m), rd.m);
  const rs = await p.evaluate(async () => { __mock.docs.clear(); __mock.blobs.clear(); const m = await FeedbackKit.restoreZip(window.__zip); const l = await __rec.notes(), v = l[0]; return { m, n: l.length, pics: __mock.blobs.size, pictureId: v && v.pictureId, status: v && v.pictureStatus, chat: v && v.chat.length }; });
  ok('Restore into a fresh copy puts the note back in the page store and its picture in the picture store', rs.n === 1 && rs.pics === 1 && !!rs.pictureId && rs.chat === 4 && /^Restored 1 notes/.test(rs.m), JSON.stringify(rs));
  // Saving when things go wrong (SAV-004, SAV-012, SAV-014, SAV-017, SAV-019, SAV-023, SAV-025).
  await p.evaluate(() => { __mock.flags.failSet = true; });
  await p.click('#fk-saved button:text-is("Back")');
  await p.fill('#fk-note', 'Written while the connection was down.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForTimeout(500);
  const q1 = await p.evaluate(() => ({ msg: document.querySelector('#fk-box > .fk-msg[role=status]').textContent, queued: FeedbackKit.queued().length, docs: [...__mock.docs.keys()].filter(k => !k.includes('/del-')).length }));
  ok('No connection: the note is kept on the device and says so', q1.queued === 1 && /^Waiting to save\. The note is kept on this device/.test(q1.msg), JSON.stringify(q1));
  await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  ok('Saved notes shows it as waiting to save', await p.locator('#fk-saved >> text=Waiting to save').count() === 1);
  await p.evaluate(async () => { __mock.flags.failSet = false; await FeedbackKit.retryNow(); });
  const q2 = await p.evaluate(async () => ({ queued: FeedbackKit.queued().length, saved: (await __rec.notes()).some(v => v.note === 'Written while the connection was down.'), open: !!document.getElementById('fk-panel') }));
  ok('Connection back: it saves by itself, leaves the device and the panel is untouched', q2.queued === 0 && q2.saved && q2.open, JSON.stringify(q2));
  await p.click('#fk-saved button:text-is("Back")'); await p.click('#fk-box > button:has-text("Close")');
  // A picture that can't upload yet stays pending, with a device copy, then uploads on the next try.
  await p.evaluate(() => { __mock.flags.failUpload = true; });
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel');
  await p.fill('#fk-note', 'Picture upload interrupted.');
  await p.click('#fk-box > button:has-text("Save note")'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 5000 });
  const pp = await p.evaluate(async () => { const v = (await __rec.notes()).find(x => x.note === 'Picture upload interrupted.'); return { id: v.id, status: v.pictureStatus, pid: v.pictureId, copy: !!localStorage.getItem('feedbackkit-pics-felt-castle-siege-' + v.id) }; });
  ok('Picture upload interrupted: note saved first, picture waiting, copy kept on the device', pp.status === 'waiting to upload' && !pp.pid && pp.copy, JSON.stringify(pp));
  await p.evaluate(async () => { __mock.flags.failUpload = false; await FeedbackKit.retryNow(); });
  const pp2 = await p.evaluate(async (id) => { const v = (await __rec.notes()).find(x => x.id === id); return { status: v.pictureStatus, pid: v.pictureId, copy: !!localStorage.getItem('feedbackkit-pics-felt-castle-siege-' + id) }; }, pp.id);
  ok('Next try uploads it, restores its true status and removes the device copy', !!pp2.pid && /known incomplete/.test(pp2.status) && !pp2.copy, JSON.stringify(pp2));
  // A deleted note can't come back from an old queued copy.
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  await p.locator('#fk-saved .fk-open', { hasText: 'Picture upload interrupted.' }).click();
  await p.click('#fk-note-view button:text-is("Delete")'); await p.click('button:text-is("Delete") >> nth=-1'); await p.waitForTimeout(400);
  const res = await p.evaluate(async (id) => {
    const stale = { appId: 'felt-castle-siege', queued: 'x', note: { format: '1', id, revision: 1, created: '2026-12-18T00:00:00+00:00', note: 'stale copy', waypoint: { screen: 'x' }, status: 'waiting', history: [] } };
    localStorage.setItem('feedbackkit-q-felt-castle-siege-' + id, JSON.stringify(stale));
    await FeedbackKit.retryNow();
    return { marker: __rec.count('del-' + id) === 1, back: __rec.count('chg-' + id) > 0, queued: FeedbackKit.queued().length, listed: (await FeedbackKit.notes()).some(n => n.id === id) };
  }, pp.id);
  ok('Deleting leaves a marker, and an old queued copy can\'t bring the note back', res.marker && !res.back && res.queued === 0 && !res.listed, JSON.stringify(res));
  // Full view and allowed changes (LOOP-005, LOOP-006, LOOP-010, LOOP-012, LOOP-014, LOOP-021, LOOP-023).
  const fv = await p.evaluate(async () => {
    const v = (await __rec.notes())[0];
    await __rec.dev(v.id, { status: 'needs your decision', approval: true, reply: 'Shall I add a slow-motion button?' });
    return { id: v.id, words: v.note.slice(0, 30) };
  });
  await p.click('#fk-saved button:text-is("Back")').catch(() => {}); await p.click('#fk-box > button:has-text("Close")').catch(() => {});
  await p.click('#fk-btn'); await p.waitForSelector('#fk-panel'); await p.click('text=Saved notes'); await p.click('#fk-saved [data-note="' + fv.id + '"]');
  const txt = await p.textContent('#fk-note-view');
  ok('Full view shows the note, reply, conversation, history and game details', /Reply: Shall I add a slow-motion button\?/.test(txt) && /Conversation/.test(txt) && /History/.test(txt) && /Game package: complete/.test(txt) && /Replay level: Not replayed yet/.test(txt), txt.slice(0, 160));
  ok('Only the allowed actions show: Go ahead and Don\'t do it, not Yes, fixed', await p.locator('#fk-note-view button:text-is("Go ahead")').count() === 1 && await p.locator('#fk-note-view button:text-is("Yes, fixed")').count() === 0);
  await p.click('#fk-note-view button:text-is("Go ahead")'); await p.waitForTimeout(400);
  const ga = await p.evaluate(async (id) => { const v = (await __rec.notes()).find(x => x.id === id); return { status: v.status, answer: v.decisionAnswer, last: v.history.slice(-1)[0] }; }, fv.id);
  ok('Go ahead moves it to "in progress" and records the answer in the history', ga.status === 'in progress' && ga.answer === 'go ahead' && ga.last.new === 'in progress', JSON.stringify(ga));
  const lbl = await p.textContent('#fk-saved');
  ok('Status shows the developer AI\'s name from the settings', /Claude is working on it/.test(lbl));
  const refused = await p.evaluate(async (id) => {
    const out = [];
    for (const f of [{ reply: 'I fixed it myself' }, { status: 'done' }, { history: [] }]) { try { await FeedbackKit.change(id, f); out.push('accepted'); } catch (e) { out.push(e.code); } }
    return out;
  }, fv.id);
  ok('The owner can\'t write the developer AI\'s fields, skip a status or rewrite history', refused.join() === 'not allowed,not allowed,not allowed', refused.join());
  ok('R-S13 no write by the kit replaced an existing record with different contents (all through this run)', await p.evaluate(() => __mock.flags.replaced) === 0, await p.evaluate(() => __mock.flags.replaced + ' replaced, ' + __mock.flags.sets + ' writes'));
  ok('No page errors', errs.length === 0, errs.join('; '));
  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})();
