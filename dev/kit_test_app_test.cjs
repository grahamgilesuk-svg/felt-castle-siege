// Checks the SAME kit core in an ordinary app (not a game), in a plain browser and with a stand-in for Claude.
// Usage: CHROMIUM_PATH=/path/to/chrome node dev/kit_test_app_test.cjs
'use strict';
const path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const url = 'file://' + path.join(__dirname, 'test-app', 'test_app_dev.html');
const mock = `(() => {
  const docs = new Map(), blobs = new Map(); let n = 0;
  const snap = (v) => ({ exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)) });
  const db = { doc: (p) => ({ acquire: async (o) => { const L = (window.__leases = window.__leases || new Map()); const cur = L.get(p); if (window.__leaseRefuse || (cur && cur.holder !== o.holder && cur.until > Date.now())) return { acquired: false }; L.set(p, { holder: o.holder, until: Date.now() + o.ttlMs }); return { acquired: true }; }, set: async (v) => { docs.set(p, JSON.parse(JSON.stringify(v))); }, update: async (v) => { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); }, get: async () => snap(docs.get(p)), delete: async () => { docs.delete(p); } }),
    collection: (c) => ({ get: async () => ({ docs: [...docs.entries()].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => snap(v)) }) }) };
  const assets = { upload: async (b) => { const id = 'a' + (++n); blobs.set(id, b); return { id, url: '/_blob/' + id }; }, delete: async (id) => ({ deleted: blobs.delete(id) }), list: async () => ({ usage: { bytes: 1, maxBytes: 1048576 } }) };
  const sample = async (msgs, opts) => { window.__ask = { n: msgs.length, images: (opts.images || []).length, facts: msgs[0].content }; const t = 'The list shows three books.'; opts.onText && opts.onText({ text: t }); return { text: t }; };
  sample.limits = async () => ({ images: true });
  window.__mock = { docs, blobs };
  window.claude = { use: (name) => new Promise(r => setTimeout(() => r({ db, assets, downloads: null, user: { isOwner: async () => true }, sample }[name] || null), 30)) };
})();`;
(async () => {
  const b = await chromium.launch({ executablePath: (process.env.CHROMIUM_PATH || (require('fs').existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)) });
  let fails = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); if (!c) fails++; };
  for (const withClaude of [false, true]) {
    const label = withClaude ? 'Claude page: ' : 'Plain browser: ';
    const p = await b.newPage({ viewport: { width: 390, height: 844 } });
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    if (withClaude) await p.addInitScript(mock);
    await p.goto(url); await p.waitForSelector('#fk-btn');
    ok(label + 'kit starts in an ordinary app', true, await p.evaluate(() => FeedbackKit.mode()));
    await p.click('#fk-btn'); await p.waitForSelector('#fk-panel', { timeout: 15000 });
    await p.waitForTimeout(300);
    const pic = await p.evaluate(() => { const c = document.querySelector('#fk-pic canvas'); return c ? c.width + 'x' + c.height : 'none'; });
    ok(label + 'page picture taken by the page connection', pic !== 'none' && !pic.startsWith('0'), pic);
    if (withClaude) {
      await p.fill('#fk-ask', 'Does the list look right?'); await p.click('text=Ask Claude');
      await p.waitForFunction(() => window.__ask && !/Thinking/.test(document.querySelector('.fk-ai').textContent));
      const a = await p.evaluate(() => window.__ask);
      ok(label + 'chat gets the picture and the app\'s facts', a.images === 1 && /"books":3/.test(a.facts));
    }
    await p.fill('#fk-note', 'Test note from the reading list');
    await p.click('text=Save note'); await p.waitForSelector('#fk-panel', { state: 'detached', timeout: 5000 });
    const notes = await p.evaluate(async () => await FeedbackKit.notes());
    const n = notes[0] || {};
    ok(label + 'note saved with the app\'s state report and no game package', notes.length === 1 && n.state && n.state.report && n.state.report.books === 3 && !n.game, JSON.stringify(n.state));
    ok(label + 'no page errors', errs.length === 0, errs.join('; '));
    await p.close();
  }
  await b.close(); console.log(fails + ' failure(s)'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
