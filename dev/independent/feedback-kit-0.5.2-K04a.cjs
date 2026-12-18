// Feedback Kit 0.5.2, commit 70d3f92. Only K04a, with and without a second Delete.
// Run from the repository root: node /path/to/feedback-kit-0.5.2-K04a.cjs
// Needs Node, Playwright and Chromium. Set CHROMIUM_PATH for a custom browser.
// All notes are invented. Two fresh browser profiles share a simulated store.
// All page requests are answered locally. No kit code or existing browser data is changed.
// A holds the only copy of some new words. B deletes its different version.
// A must keep its own words even if Delete is pressed on the still-open version from B.
// Exit 0 = both kept, 1 = at least one lost, 2 = test could not be completed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(require.resolve('playwright', {paths: [process.cwd(), __dirname]}));
const kit = path.resolve('dev/feedback-kit');
const scripts = new Map(['revlog.js','store-revlog.js','core.js'].map(name =>
  ['/' + name, fs.readFileSync(path.join(kit, name), 'utf8')]));
const waiting = 'Unseen version ' + 'x'.repeat(800);
const other = 'Other device version';
const html = `<!doctype html><title>Invented note</title>
<script>window.FeedbackKitSettings = {appId:'test', developmentFlag:true};</script>
<script src="/revlog.js"></script><script src="/store-revlog.js"></script><script src="/core.js"></script>
<body><script>
const records = {
  limit: {records:25000},
  list: () => db('list'),
  put: (key, value) => db('put', key, value),
  get: key => db('get', key),
  del: key => db('del', key)
};
window.store = FeedbackKitRevStore.make({settings:FeedbackKitSettings, records});
FeedbackKit.addPlatform({priority:1, detect:async () => ({
  name:'Simulated shared storage', isOwner:async () => true, store:window.store
})});
FeedbackKit.setHost({kind:'page', screenName:()=>'Test screen', capture:()=>null});
</script></body>`;

async function run(browser, secondDelete) {
  const data = new Map();
  let complete = false;
  const contexts = [];
  async function device() {
    const ctx = await browser.newContext({serviceWorkers:'block'});
    contexts.push(ctx);
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    await p.exposeFunction('db', (op, name, text) => {
      if (op === 'list') return {complete, items:[...data].map(([name,text])=>({name,text}))};
      if (op === 'get') return data.get(name) ?? null;
      if (op === 'put') { data.set(name, text); return true; }
      if (op === 'del') return data.delete(name);
      throw Error('Unexpected operation');
    });
    await p.route('**/*', r => {
      const u = new URL(r.request().url());
      if (u.origin !== 'https://kit.invalid') return r.abort();
      if (u.pathname === '/') return r.fulfill({contentType:'text/html', body:html});
      if (scripts.has(u.pathname)) return r.fulfill({contentType:'text/javascript', body:scripts.get(u.pathname)});
      return r.abort();
    });
    await p.goto('https://kit.invalid/');
    await p.locator('#fk-btn').waitFor();
    return p;
  }
  // Check the full text in both profiles and in every shared record, even hidden ones.
  const local = p => p.evaluate(words => Object.keys(localStorage).filter(k =>
    k !== 'filler' && localStorage.getItem(k).includes(words)), waiting);
  const shared = () => [...data.values()].some(t => t.includes(waiting));
  const button = (page,name) => page.getByRole('button',{name,exact:true});
  try {
    const a = await device(), b = await device();
    // Leave space for the normal note and draft, too little for the larger review copy.
    await a.evaluate(() => localStorage.setItem('filler', '0'.repeat(5*1024*1024-3800)));
    await a.locator('#fk-btn').click();
    await a.locator('#fk-note').fill(waiting);
    await button(a,'Save note').click();
    await button(a,'Waiting to save').waitFor();
    const ids = await a.evaluate(()=>FeedbackKit.queued());
    assert.equal(ids.length,1);
    const id = ids[0], queueKey = 'feedbackkit-q-test-' + id;
    assert.deepEqual(await local(a), [queueKey], 'Waiting copy must be the only copy on A');
    assert.equal(await a.evaluate(k=>JSON.parse(localStorage.getItem(k)).note.note,queueKey),waiting);
    assert.equal(shared(), false);
    complete = true;
    // Same two different versions of ONE note as in the original K04a.
    await b.evaluate(async ({id,other}) => store.save({format:'1', id, revision:1,
      note:other, status:'waiting', created:'2026-01-01T00:00:00Z',
      waypoint:{screen:'Test screen'}, history:[]}), {id,other});
    await button(a,'Saved notes').click();
    await a.locator('.fk-open').filter({hasText:other}).click();
    await a.locator('#fk-note-view').getByText(other,{exact:false}).first().waitFor();
    // B deletes its version. A retries while still looking at B's version.
    await b.evaluate(async () => store.remove((await store.list())[0]));
    await a.evaluate(() => FeedbackKit.retryNow());
    assert.equal(await a.evaluate(id => store.isDeleted(id),id), true);
    const before = await local(a);
    assert.deepEqual(before,[queueKey],'A must still hold the only copy after retry');
    assert.equal(shared(),false);
    assert.deepEqual(await local(b),[]);
    if (secondDelete) {
      // Use the kit's own buttons. Never call queueDrop or remove local data in the test.
      const view = a.locator('#fk-note-view');
      await button(view,'Delete').click();
      await view.locator('button.fk-on').filter({hasText:/^Delete$/}).click();
      await view.waitFor({state:'detached'});
      await a.locator('#fk-saved').waitFor();
    }
    const afterClick = await local(a);
    assert.ok([...data.values()].some(t=>t.includes(other)), 'B’s stored version should still exist');
    await a.reload();
    await a.locator('#fk-btn').waitFor();
    await a.evaluate(() => FeedbackKit.retryNow());
    const afterReload = await local(a), onB = await local(b);
    const held = await a.evaluate(async w => (await store.heldChanges()).some(x=>x.state?.note===w),waiting);
    await a.locator('#fk-btn').click();
    await button(a,'Saved notes').click();
    await a.locator('#fk-saved').waitFor();
    const review = a.getByRole('button',{name:/held for your review/});
    if (await review.count()) {
      await review.click();
      await a.locator('#fk-held').waitFor();
    }
    const listed = (await a.locator('#fk-held').allInnerTexts()).some(t=>t.includes(waiting.slice(0,50)));
    const kept = !!(afterReload.length || onB.length || shared() || held);
    console.log(kept ? 'PASS' : 'FAIL', 'K04a', secondDelete ? 'Delete on A too' : 'control',
      {before:before.length,afterClick:afterClick.length,afterReload:afterReload.length,
       onB:onB.length,shared:shared(),held,listed});
    return kept;
  } finally { await Promise.all(contexts.map(c=>c.close())); }
}
(async () => {
  const executablePath = process.env.CHROMIUM_PATH ||
    (fs.existsSync('/usr/lib/chromium/chromium') ? '/usr/lib/chromium/chromium' : undefined);
  const browser = await chromium.launch({executablePath,headless:true});
  try {
    const control = await run(browser,false);
    const repeat = await run(browser,true);
    if (!control || !repeat) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=2;});
