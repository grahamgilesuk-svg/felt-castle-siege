// Feedback Kit 0.5.3 (7ba15fc). Can an older save clear the only waiting copy of newer words?
// From the repository root, run: node /path/to/feedback-kit-0.5.3-waiting-copy.cjs
// Requires Node, Playwright and Chromium. Set CHROMIUM_PATH if needed.
// Invented information only. Fresh browser profiles, real browser storage and the
// unmodified kit. All page requests are answered locally. Only the shared store
// is simulated. No note, ID, queue item or saved record is injected or edited.
// Runs take about 32 seconds. Uses the kit's own 15 s timeout and 30 s automatic retry.
// Exit 0 = all kept, 1 = lost copy, 2 = test could not be completed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require(require.resolve('playwright', {paths:[process.cwd(), __dirname]}));
const scripts = new Map(['revlog.js','store-revlog.js','core.js'].map(f =>
  ['/' + f, fs.readFileSync(path.resolve('dev/feedback-kit', f), 'utf8')]));
const older = 'The old sign said North. ' + 'a'.repeat(1860);
const newer = 'Correction, the sign said South. ' + 'b'.repeat(770);
const html = `<!doctype html><title>Invented sign</title>
<script>window.FeedbackKitSettings = {appId:'test',developmentFlag:true};</script>
<script src="/revlog.js"></script><script src="/store-revlog.js"></script><script src="/core.js"></script>
<body><script>
const records = {list:()=>db('list'), get:k=>db('get',k), put:(k,v)=>db('put',k,v), del:k=>db('del',k)};
window.store = FeedbackKitRevStore.make({settings:FeedbackKitSettings,records});
FeedbackKit.addPlatform({priority:1,detect:async()=>({
  name:'Simulated shared storage',isOwner:async()=>true,store:window.store
})});
FeedbackKit.setHost({kind:'page',screenName:()=>'Test screen',capture:()=>null});
</script></body>`;
const delay = ms => new Promise(r=>setTimeout(r,ms));
async function run(browser, overlap, remove) {
  const name = !overlap ? 'Control: earlier save finishes before retry' :
    remove ? 'Retry overlaps earlier save, then Delete' : 'Retry overlaps earlier save, no Delete';
  const ctx = await browser.newContext({serviceWorkers:'block'});
  const p = await ctx.newPage();
  p.setDefaultTimeout(22000);
  const data = new Map();
  let release, blocked = false, complete = true, reads = 0;
  const gate = new Promise(r=>{release=r});
  const button = (page,name)=>page.getByRole('button',{name,exact:true});
  const shared = words=>[...data.values()].some(t=>t.includes(words));
  const local = words=>p.evaluate(w=>Object.keys(localStorage).filter(k=>
    k!=='filler' && localStorage.getItem(k).includes(w)),words);
  const copies = async()=>({local:(await local(newer)).length,shared:shared(newer)});
  try {
    await p.exposeFunction('db', async (op,key,text)=>{
      if(op==='list') { reads++; return {complete,items:[...data].map(([name,text])=>({name,text}))}; }
      if(op==='get') return data.get(key) ?? null;
      if(op==='del') return data.delete(key);
      if(op==='put') {
        if(key.startsWith('chg-') && text.includes(older)) { blocked=true; await gate; }
        data.set(key,text);
        return true;
      }
      throw Error('Unexpected operation');
    });
    await p.route('**/*',r=>{
      const u = new URL(r.request().url());
      if(u.origin!=='https://kit.invalid') return r.abort();
      if(u.pathname==='/') return r.fulfill({contentType:'text/html',body:html});
      if(scripts.has(u.pathname)) return r.fulfill({contentType:'text/javascript',body:scripts.get(u.pathname)});
      return r.abort();
    });
    await p.goto('https://kit.invalid/');
    await p.locator('#fk-btn').waitFor();
    // Leave room for the shorter waiting note, but not the larger prepared copies.
    await p.evaluate(()=>localStorage.setItem('filler','0'.repeat(5*1024*1024-3800)));
    await p.locator('#fk-btn').click();
    await p.locator('#fk-note').fill(older);
    await button(p,'Save note').click();
    await p.getByText(/Keep this panel open until it saves/).waitFor();
    assert.ok(blocked && !shared(older),'Earlier save must still be in progress');
    assert.deepEqual(await p.evaluate(()=>FeedbackKit.queued()),[]);
    // The panel stays open and allows corrections. The next read is incomplete.
    complete = false;
    await p.locator('#fk-note').fill(newer);
    await button(p,'Save note').click();
    await button(p,'Waiting to save').waitFor();
    const ids = await p.evaluate(()=>FeedbackKit.queued());
    assert.equal(ids.length,1);
    const id = ids[0], qkey = 'feedbackkit-q-test-'+id;
    assert.deepEqual(await local(newer),[qkey]);
    assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).note.note,qkey),newer);
    assert.equal(shared(newer),false);
    const before = await copies();
    complete = true;
    if(!overlap) {
      release();
      for(let i=0; i<100 && !shared(older); i++) await delay(20);
      assert.ok(shared(older));
      await delay(150);
    }
    if(remove) {
      await button(p,'Saved notes').click();
      await p.locator('.fk-open').filter({hasText:'Correction, the sign'}).click();
      await p.locator('#fk-note-view').waitFor();
    }
    // Automatic retry starts 30 seconds after the panel button is installed.
    // Observe the store reads. Do not call retryNow() or change the clock.
    assert.ok(await p.evaluate(()=>performance.now()<29000),'Missed the first retry window');
    await p.waitForFunction(()=>performance.now()>29500);
    const initialReads = reads;
    for(let i=0; i<300 && reads===initialReads; i++) await delay(20);
    assert.ok(reads>initialReads,'The automatic retry must start');
    await delay(400);
    if(remove) {
      const view = p.locator('#fk-note-view');
      await button(view,'Delete').click();
      await view.locator('button.fk-on').filter({hasText:/^Delete$/}).click();
      await view.waitFor({state:'detached'});
      assert.equal(await p.evaluate(id=>store.isDeleted(id),id),true);
    }
    const duringRetry = await copies();
    release();
    const waitForRetry = ()=>p.waitForFunction(async ()=>
      !(await navigator.locks.query()).held.some(x=>x.name==='feedbackkit-retry-test'));
    await waitForRetry();
    const after = await copies();
    assert.ok(shared(older),'Earlier words must have reached the shared store');
    const oldRecord = [...data].find(([k,t])=>k.startsWith('chg-') && t.includes(older));
    assert.equal(JSON.parse(JSON.parse(oldRecord[1]).b).note,id,'Both versions must have the same kit-generated ID');
    await p.reload();
    await p.locator('#fk-btn').waitFor();
    await waitForRetry();
    const reloaded = await copies();
    const held = await p.evaluate(async w=>(await store.heldChanges()).some(c=>c.state?.note===w),newer);
    const kept = !!(reloaded.local || reloaded.shared || held);
    console.log(kept?'PASS':'FAIL',name,{before,duringRetry,after,reloaded,held,olderSaved:shared(older)});
    return kept;
  } finally { release(); await ctx.close(); }
}
(async()=>{
  const executablePath = process.env.CHROMIUM_PATH ||
    (fs.existsSync('/usr/lib/chromium/chromium')?'/usr/lib/chromium/chromium':undefined);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const results=await Promise.allSettled([[false,false],[true,false],[true,true]].map(args=>run(browser,...args)));
    for(const r of results) if(r.status==='rejected') throw r.reason;
    if(results.some(r=>!r.value)) process.exitCode=1;
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=2;});
