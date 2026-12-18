// LABELLED COPY made by the developer AI of ChatGPT's feedback-kit-0.5.4-late-save.cjs (kept unchanged in dev/independent/).
// Kit 0.5.5 blocks the original route, as the original's header anticipates: a late answer from a closed
// panel no longer re-enables Save in the next panel. So this copy checks the changed behaviour separately:
//   L1  the original browser scenario up to that point: Save stays disabled, no wrong message, the words stay,
//       and after the older save ends (success / temporary failure / timeout) its words survive a reload.
//   L2  using ChatGPT's own core harness (from feedback-kit-0.5-independent.cjs), the exact dangerous order
//       is forced directly: an older version reaches the waiting area AFTER newer words are waiting.
//       Both must stay until each is confirmed stored, and none may replace the other.
// Also labelled: closing a panel while it is still saving now offers 'Close' (the words stay in the draft) instead of 'Discard'.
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
    await p.locator('#fk-panel button').filter({hasText:/^(Discard|Close)$/}).last().click();   // labelled: 0.5.5 shows 'Close' (still saving) instead of 'Discard'
    await p.locator('#fk-panel').waitFor({state:'detached'});
    if(mode==='timeout') await sleep(3500);
    // Start a different note while the previous panel's request is outstanding.
    await p.locator('#fk-btn').click();
    await submit(older);
    assert.notEqual(ids.get(prior),ids.get(older));
    assert.equal(await p.locator('#fk-panel button:disabled').filter({hasText:/^Saving/}).count(),1);
    // In the timer case the kit itself times out each write after 15 seconds.
    // Otherwise the first panel gets a late temporary error. It has no room to queue.
    // ---- Labelled change: from here the original expects the bug (Save re-enabled by the closed panel). ----
    if(mode!=='timeout') first.release(); else await sleep(Math.max(0,15600-3500));
    await sleep(600);
    const btnText=await p.locator('#fk-panel button').filter({hasText:/^(Saving…|Save note|Waiting to save|Saved)$/}).first().textContent();
    const stillDisabled=await p.locator('#fk-panel button:disabled').filter({hasText:/^Saving/}).count()===1;
    const wrongMsg=await p.getByText(/Keep this panel open until it saves/).count();
    const boxKept=await p.locator('#fk-note').inputValue();
    // Now the older save ends (success, temporary failure, or the kit's own timeout).
    if(mode==='timeout') await sleep(Math.max(0,oldStarted+15600-Date.now()));
    second.release();
    await sleep(800);
    const panelAfter=await p.locator('#fk-panel').count() ? await p.locator('#fk-panel').innerText() : '(closed)';
    recovered=true;
    await p.reload();
    await p.locator('#fk-btn').waitFor();
    await p.waitForFunction(async()=>!(await navigator.locks.query()).held.some(x=>x.name==='feedbackkit-retry-test'));
    await p.evaluate(()=>FeedbackKit.retryNow());
    await sleep(500);
    const olderKept=shared(older) || (await local(older)).length>0 ||
      await p.evaluate(async w=>(await store.heldChanges()).some(c=>c.state?.note===w),older);
    const ok=stillDisabled && !wrongMsg && boxKept===older && olderKept;
    console.log(ok?'PASS':'FAIL','L1 '+mode+': a late failure from a closed panel leaves the next panel alone, and its words survive reload',
      JSON.stringify({stillDisabled,btnText,wrongMsg,boxKept:boxKept===older,olderKept,olderInStore:shared(older),
        panelAfter:panelAfter.includes('Waiting to save')?'waiting to save':panelAfter.includes('Keep this panel open')?'keep open':panelAfter.slice(0,40)}));
    return ok;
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
    await part2();
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=2;});

// ---------- L2: ChatGPT's harness, copied from feedback-kit-0.5-independent.cjs ----------
async function part2(){
  const vm=require('node:vm');
  const K=path.resolve('dev/feedback-kit'); const src=f=>fs.readFileSync(path.join(K,f),'utf8');
  const error=code=>Object.assign(new Error(code),{code});
  const note=(id,words)=>({format:'1',id,revision:1,note:words,status:'waiting',created:'2026-01-01T00:00:00Z',waypoint:{screen:'Test screen'},history:[]});
  const body=t=>JSON.parse(JSON.parse(t).b);
  function memory(){const m=new Map();return {m,get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}}
  function element(tag){return {tag,children:[],style:{},attrs:{},textContent:'',classList:{contains:()=>false,toggle(){}},appendChild(x){this.children.push(x);return x},setAttribute(k,v){this.attrs[k]=v},addEventListener(){},scrollIntoView(){},querySelector(){return null}};}
  const w={records:new Map(),complete:true};
  w.adapter={limit:{records:25000},get:async k=>w.records.get(k)??null,list:async()=>({complete:w.complete,items:[...w.records].map(([name,text])=>({name,text}))}),
    put:async(k,t)=>{if(w.beforePut)await w.beforePut(k,t);w.records.set(k,t)},del:async k=>w.records.delete(k)};
  const local=memory();
  const document={readyState:'loading',addEventListener(){},head:element('head'),createElement:element,body:element('body')};
  const window={localStorage:local,crypto:globalThis.crypto,document,navigator:{},addEventListener(){},FeedbackKitSettings:{developmentFlag:true,appId:'test'}};
  const ctx=vm.createContext({window,crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,Date,atob,btoa,Blob,console,setTimeout,clearTimeout});
  for(const f of ['revlog.js','store-revlog.js'])vm.runInContext(src(f),ctx);
  const marker="  // Start after every connector script has loaded.";
  vm.runInContext(src('core.js').replace(marker,`global.__check={use:function(s){platform={store:s};},queuePut:queuePut,queueAll:queueAll,retryQueue:retryQueue};`+marker),ctx);
  const store=window.FeedbackKitRevStore.make({settings:window.FeedbackKitSettings,records:w.adapter}); const core=window.__check; core.use(store);
  const stored=()=>[...w.records].filter(([k])=>k.startsWith('chg-')).map(([k,t])=>body(t).state.note);
  const waitingWords=()=>core.queueAll().map(e=>e.note.note);
  const NEW='Correction, the sign said South.', OLD='The old sign said North.';
  core.queuePut(note('one',NEW));                       // newer words waiting
  core.queuePut(note('one',OLD));                       // then the older version fails late and is put in the waiting area
  const both=waitingWords();
  w.beforePut=async(k,t)=>{ if(k.startsWith('chg-')&&body(t).state.note===NEW) throw error('temporary'); };   // only the older one can be stored
  await core.retryQueue();
  const afterFirst={waiting:waitingWords(),stored:stored()};
  w.beforePut=null; await core.retryQueue();
  const afterSecond={waiting:waitingWords(),stored:stored()};
  const ok= both.includes(NEW)&&both.includes(OLD) && afterFirst.waiting.includes(NEW) && !afterFirst.waiting.includes(OLD)
    && afterFirst.stored.includes(OLD) && afterSecond.stored.includes(NEW) && afterSecond.stored.includes(OLD) && afterSecond.waiting.length===0;
  console.log(ok?'PASS':'FAIL','L2 an older version arriving after newer waiting words never replaces them; each leaves only once stored',JSON.stringify({both,afterFirst,afterSecond}));
  if(!ok) process.exitCode=1;
}
