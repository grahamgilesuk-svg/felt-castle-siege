// Feedback Kit 0.5.4, 08e7bd7. Can a late failure replace a newer waiting note?
// From the repository root: node /path/to/feedback-kit-0.5.4-late-save.cjs
// Requires Playwright and Chromium. Set CHROMIUM_PATH if necessary.
// Only invented words in fresh browser profiles. The kit files are unmodified.
// No network requests leave the test. The shared store can delay or refuse
// writes. The only direct browser storage write by this test is space filler.
// No note identifiers are supplied. All note actions use the kit's buttons.
// Compare three outcomes for the older words: success, temporary failure
// and expiry of the kit's own 15-second timer. Each run checks the correction
// after the kit says it is waiting, after the older result, and after reload.
// The discarded panel is unrelated. No one discards the note under test.
// Exit 0 = preserved, 1 = lost, 2 = scenario could not be completed.
// If Save stays disabled when the unrelated panel fails, this route is blocked.
// In that case check the changed panel behaviour separately before claiming a pass.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(require.resolve('playwright', {paths:[process.cwd(),__dirname]}));
const files = new Map(['revlog.js','store-revlog.js','core.js'].map(name=>
  ['/'+name,fs.readFileSync(path.resolve('dev/feedback-kit',name),'utf8')]));
const prior = 'Unrelated test panel. ' + 'p'.repeat(1910);
const older = 'The old sign said North. ' + 'a'.repeat(830);
const newer = 'Correction, the sign said South. ' + 'b'.repeat(620);
const html = `<!doctype html><meta charset="utf-8"><title>Test sign</title>
<script>window.FeedbackKitSettings={appId:'test',developmentFlag:true};</script>
<script src="/revlog.js"></script><script src="/store-revlog.js"></script><script src="/core.js"></script>
<body><script>
const records={
  list:()=>db('list'), get:k=>db('get',k), del:k=>db('del',k),
  put:async(k,v)=>{
    if(!await db('put',k,v)) throw Object.assign(new Error('Temporarily unavailable'),{code:'temporary'});
  }
};
window.store=FeedbackKitRevStore.make({settings:FeedbackKitSettings,records});
FeedbackKit.addPlatform({priority:1,detect:async()=>({
  name:'Simulated shared storage',isOwner:async()=>true,store:window.store
})});
FeedbackKit.setHost({kind:'page',screenName:()=>'Test screen',capture:()=>null});
</script></body>`;
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
function gate() {
  let release;
  const waiting = new Promise(r=>{release=r});
  return {waiting,release};
}
async function until(fn,msg,ms=4000) {
  const end = Date.now()+ms;
  while(!await fn()) { if(Date.now()>end) throw new Error(msg); await sleep(25); }
}
async function run(browser,mode) {
  const ctx=await browser.newContext({serviceWorkers:'block'});
  const p=await ctx.newPage();
  const btn=name=>p.getByRole('button',{name,exact:true});
  const records=new Map(), ids=new Map(), first=gate(), second=gate();
  const shared=words=>[...records.values()].some(t=>t.includes(words));
  const local=words=>p.evaluate(w=>Object.keys(localStorage).filter(k=>
    k!=='filler' && localStorage.getItem(k).includes(w)),words);
  const queued=()=>p.evaluate(()=>FeedbackKit.queued());
  let recovered=false, oldStarted;
  try {
    await p.exposeFunction('db',async(op,key,value)=>{
      if(op==='list') return {complete:true,items:[...records].map(([name,text])=>({name,text}))};
      if(op==='get') return records.get(key)??null;
      if(op==='del') return records.delete(key);
      if(op!=='put') throw Error('Unknown store operation');
      if(!recovered && key.startsWith('chg-')) {
        const body=JSON.parse(JSON.parse(value).b), words=body.state.note;
        ids.set(words,body.note);
        if(words===prior) { await first.waiting; return false; }
        if(words===older) {
          oldStarted=Date.now();
          await second.waiting;
          if(mode!=='success') return false;
        }
        if(words===newer) return false;
      }
      records.set(key,value);
      return true;
    });
    await p.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin!=='https://kit.invalid') return route.abort();
      if(u.pathname==='/') return route.fulfill({contentType:'text/html',body:html});
      if(files.has(u.pathname)) return route.fulfill({contentType:'text/javascript; charset=utf-8',body:files.get(u.pathname)});
      return route.abort();
    });
    await p.goto('https://kit.invalid/');
    await p.locator('#fk-btn').waitFor();
    await p.evaluate(()=>localStorage.setItem('filler','0'.repeat(5*1024*1024-3500)));
    const submit=async words=>{
      await p.locator('#fk-note').fill(words);
      await btn('Save note').click();
      await until(()=>ids.has(words),'The save did not start');
    };
    // Only this unrelated panel is discarded. Its unanswered save is still running.
    await p.locator('#fk-btn').click();
    await submit(prior);
    await btn('Close').click();
    await btn('Discard').click();
    await p.locator('#fk-panel').waitFor({state:'detached'});
    if(mode==='timeout') await sleep(3500);
    // Start a different note while the previous panel's request is outstanding.
    await p.locator('#fk-btn').click();
    await submit(older);
    assert.notEqual(ids.get(prior),ids.get(older));
    assert.equal(await p.locator('#fk-panel button:disabled').filter({hasText:/^Saving/}).count(),1);
    // In the timer case the kit itself times out each write after 15 seconds.
    // Otherwise the first panel gets a late temporary error. It has no room to queue.
    if(mode!=='timeout') first.release();
    await p.getByText(/Keep this panel open until it saves/).waitFor({timeout:19000});
    assert.deepEqual(await queued(),[]);
    assert.equal(await btn('Save note').isEnabled(),true);
    assert.equal(await p.locator('#fk-note').inputValue(),older);
    // The current panel has re-enabled Save even though its own write is pending.
    await submit(newer);
    await btn('Waiting to save').waitFor({timeout:4000});
    const id=ids.get(newer);
    assert.equal(id,ids.get(older));
    assert.deepEqual(await queued(),[id]);
    const matching=await local(newer);
    assert.equal(matching.length,1,'There must be exactly one lasting copy at this point');
    const key=matching[0];
    const waiting=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).note,key);
    assert.equal(waiting.id,id);
    assert.equal(waiting.note,newer);
    assert.equal(shared(newer),false);
    const before=matching.length;
    // No further typing, saving, discarding or deleting. Only the older write finishes.
    if(mode==='timeout') {
      assert.ok(Date.now()-oldStarted<15000,'Missed the pending older write');
      await sleep(Math.max(0,oldStarted+15600-Date.now()));
      first.release();
    }
    second.release();
    if(mode==='success') await until(()=>shared(older),'Control did not save');
    await sleep(400);
    const after=(await local(newer)).length;
    const oldInQueue=await p.evaluate(({key,older})=>
      JSON.parse(localStorage.getItem(key)||'null')?.note.note===older,{key,older});
    // Reconnect and reload before the 30-second background retry. The page now
    // has only what lasted on the device or in the shared store.
    recovered=true;
    await p.reload();
    await p.locator('#fk-btn').waitFor();
    await p.waitForFunction(async()=>!(await navigator.locks.query()).held.some(x=>x.name==='feedbackkit-retry-test'));
    await p.evaluate(()=>FeedbackKit.retryNow());
    const afterReload=(await local(newer)).length;
    assert.ok(shared(older) || shared(newer) || afterReload,
      'Could not verify the return of storage or a retained copy');
    const held=await p.evaluate(async words=>(await store.heldChanges()).some(c=>c.state?.note===words),newer);
    const kept=Boolean(afterReload||shared(newer)||held);
    console.log(kept?'PASS':'FAIL',mode,{before,after,oldInQueue,afterReload,
      olderInStore:shared(older),newerInStore:shared(newer),held});
    return kept;
  } finally { first.release(); second.release(); await ctx.close(); }
}
(async()=>{
  const executablePath=process.env.CHROMIUM_PATH ||
    (fs.existsSync('/usr/lib/chromium/chromium')?'/usr/lib/chromium/chromium':undefined);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const results=await Promise.allSettled(['success','temporary','timeout'].map(mode=>run(browser,mode)));
    for(const r of results) if(r.status==='rejected') throw r.reason;
    if(results.some(r=>!r.value)) process.exitCode=1;
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=2;});
