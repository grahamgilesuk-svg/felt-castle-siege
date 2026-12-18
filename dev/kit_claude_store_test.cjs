// Runs the dev build with a stand-in for Claude's page store, assets, downloads and owner check.
const { chromium } = require('playwright');
const mock = (owner) => `
(() => {
  const docs = new Map(), blobs = new Map(); let n = 0;
  const snap = (v) => ({ exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)) });
  const db = {
    doc: (p) => ({ set: async (v) => { JSON.stringify(v); docs.set(p, JSON.parse(JSON.stringify(v))); }, update: async (v) => { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); }, get: async () => snap(docs.get(p)), delete: async () => { docs.delete(p); } }),
    collection: (c) => ({ get: async () => ({ docs: [...docs.entries()].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => snap(v)) }) })
  };
  const assets = { upload: async (b) => { const id = 'a' + (++n); blobs.set(id, b); return { id, url: '/_blob/' + id, sizeBytes: b.size, contentType: b.type }; },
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
  window.__mock = { docs, blobs, saved };
  const realFetch = window.fetch.bind(window);                                     // the page serves stored pictures at /_blob/<id>
  window.fetch = (u, o) => { const id = String(u).split('/_blob/')[1]; return id && blobs.has(id) ? Promise.resolve(new Response(blobs.get(id))) : realFetch(u, o); };
  window.claude = { use: (name) => new Promise(r => setTimeout(() => r({ db, assets, downloads, user, sample }[name] || null), 50)) };
})();`;
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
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
  const st = await p.evaluate(() => { const v = [...__mock.docs.values()][0]; return { n: __mock.docs.size, pics: __mock.blobs.size, pictureId: v && v.pictureId, status: v && v.pictureStatus, hasPic: v && 'picture' in v, launches: v && v.game.launches.length, chat: v && v.chat.length }; });
  ok('Note saved in the page store, picture stored separately', st.n === 1 && st.pics === 1 && !!st.pictureId && !st.hasPic, JSON.stringify(st));
  ok('Conversation saved with the note', st.chat === 4);
  await p.waitForTimeout(200);
  ok('Waiting count shows 1', (await p.textContent('#fk-badge')) === '1');
  await p.click('#fk-btn'); await p.click('text=Saved notes'); await p.waitForSelector('#fk-saved');
  await p.click('text=Export all notes'); await p.waitForTimeout(500);
  const ex = await p.evaluate(async () => { const s = __mock.saved[0]; const u8 = new Uint8Array(await s.data.arrayBuffer()); window.__zip = u8; return { count: __mock.saved.length, f: s.filename, blob: s.data instanceof Blob, zip: u8[0] === 0x50 && u8[1] === 0x4b, size: u8.length }; });
  ok('Export is a ZIP through the download permission, with the stored picture inside', ex.count === 1 && ex.blob && ex.zip && /notes \d{4}-\d{2}-\d{2}\.zip$/.test(ex.f) && ex.size > 20000, JSON.stringify(ex));
  await p.evaluate(async () => { const k = [...__mock.docs.keys()][0]; const v = __mock.docs.get(k); v.status = 'fixed in development'; v.history.push({ who: 'Claude', field: 'status', action: 'changed' }); });
  // Two devices: the list is shown, then another device changes the note before the owner answers.
  await p.click('#fk-saved button:has-text("Back")'); await p.click('text=Saved notes'); await p.waitForSelector('text=Yes, fixed');
  await p.evaluate(() => { const v = [...__mock.docs.values()][0]; v.revision += 1; v.reply = 'changed on another device'; });
  await p.click('text=Yes, fixed'); await p.waitForTimeout(400);
  const clash = await p.evaluate(() => { const v = [...__mock.docs.values()][0]; return { status: v.status, reply: v.reply, msg: [...document.querySelectorAll('[role=status]')].map(e => e.textContent).join(' ') }; });
  ok('A clashing answer is refused, keeping the other device\'s change', clash.status === 'fixed in development' && clash.reply === 'changed on another device' && /changed elsewhere/.test(clash.msg), JSON.stringify(clash));
  await p.click('#fk-saved button:has-text("Back")'); await p.click('text=Saved notes'); await p.waitForSelector('text=Yes, fixed');
  await p.click('text=Yes, fixed'); await p.waitForTimeout(400);
  const conf = await p.evaluate(() => { const v = [...__mock.docs.values()][0]; return { status: v.status, confirmed: v.confirmed, history: v.history.length, first: v.history[0].action, reply: v.reply }; });
  ok('Owner confirms a fix from the app, history added to, not rewritten', conf.status === 'done' && conf.confirmed === 'yes, fixed' && conf.history === 4 && conf.first === 'created' && conf.reply === 'changed on another device', JSON.stringify(conf));
  await p.click('#fk-saved button:has-text("Delete")'); await p.click('button:has-text("Delete") >> nth=-1');
  await p.waitForTimeout(400);
  const del = await p.evaluate(() => ({ n: __mock.docs.size, pics: __mock.blobs.size }));
  ok('Delete asks in the panel, then removes the note and its picture', del.n === 0 && del.pics === 0, JSON.stringify(del));
  const rs = await p.evaluate(async () => { const m = await FeedbackKit.restoreZip(window.__zip); const v = [...__mock.docs.values()][0]; return { m, n: __mock.docs.size, pics: __mock.blobs.size, pictureId: v && v.pictureId, status: v && v.pictureStatus, chat: v && v.chat.length }; });
  ok('Restore puts the note back in the page store and its picture back in the picture store', rs.n === 1 && rs.pics === 1 && !!rs.pictureId && rs.chat === 4 && /^Restored 1 notes/.test(rs.m), JSON.stringify(rs));
  ok('No page errors', errs.length === 0, errs.join('; '));
  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})();
