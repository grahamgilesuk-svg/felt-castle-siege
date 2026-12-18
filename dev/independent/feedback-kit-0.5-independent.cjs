// Independent saving tests for kit 0.5, commit 0eef180.
// Run from the repository root: node /path/to/feedback-kit-0.5-independent.cjs
// Invented notes only. No network or real storage. No source files modified.
// The actual core runs in a minimal DOM stand-in (no browser); an in-memory
// exposure of existing internal functions allows checking queue and rendered labels.
// Tests marked PASS are preservation successes; FAIL reproduces a kit fault.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const K=path.resolve('dev/feedback-kit');
const src=f=>fs.readFileSync(path.join(K,f),'utf8');
const result=async p=>{try{return await p}catch(e){return {error:e.code||e.message}}};
const error=code=>Object.assign(new Error(code),{code});
const note=(id='one',words='First version')=>({format:'1',id,revision:1,note:words,status:'waiting',created:'2026-01-01T00:00:00Z',waypoint:{screen:'Test screen'},history:[]});
const body=t=>JSON.parse(JSON.parse(t).b);
const recordWords=w=>[...w.records].filter(([k])=>k.startsWith('chg-')).map(([k,t])=>body(t).state.note);
const prepWords=local=>[...local.m].filter(([k])=>k.startsWith('feedbackkit-prep-')).map(([k,t])=>body(JSON.parse(t).change.text).state.note);
function memory(){const m=new Map();return {m,get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}}
function element(tag){
  return {tag,children:[],style:{},attrs:{},textContent:'',classList:{contains:()=>false,toggle(){}},
    appendChild(x){this.children.push(x);return x},setAttribute(k,v){this.attrs[k]=v},addEventListener(){},scrollIntoView(){},querySelector(){return null}};
}
function texts(e){return [e.textContent,...e.children.flatMap(texts)].filter(Boolean)}
function world(){
  const w={records:new Map(),complete:true};
  w.adapter={limit:{records:25000},get:async k=>w.records.get(k)??null,
    list:async()=>({complete:w.complete,items:[...w.records].map(([name,text])=>({name,text}))}),
    put:async(k,t)=>{if(w.beforePut)await w.beforePut(k,t);w.records.set(k,t);if(w.afterPut)await w.afterPut(k,t)},
    del:async k=>w.records.delete(k)};
  w.device=(local=memory())=>{
    const document={readyState:'loading',addEventListener(){},head:element('head'),createElement:element,body:element('body')};
    const window={localStorage:local,crypto:globalThis.crypto,document,navigator:{},addEventListener(){},FeedbackKitSettings:{developmentFlag:true,appId:'test'}};
    const ctx=vm.createContext({window,crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,Date,atob,btoa,Blob,console,setTimeout,clearTimeout});
    for(const f of ['revlog.js','store-revlog.js'])vm.runInContext(src(f),ctx);
    // Expose existing functions before the closure ends. No implementation changed.
    const core=src('core.js');
    const marker="  // Start after every connector script has loaded.";
    if(!core.includes(marker))throw Error('core exposure marker missing');
    vm.runInContext(core.replace(marker,`
      global.__check = { use: function(s) { platform = {store:s}; },
        queuePut:queuePut, queueDrop:queueDrop, queueAll:queueAll, withQueued:withQueued,
        retryQueue:retryQueue, renderSaved:renderSaved, buildZip:buildZip, restoreBytes:restoreBytes };
      `+marker),ctx);
    const store=window.FeedbackKitRevStore.make({settings:window.FeedbackKitSettings,records:w.adapter});
    const coreApi=window.__check;coreApi.use(store);
    return {store,local,core:coreApi,api:window.FeedbackKit};
  };
  return w;
}
let pass=0,fail=0;
async function test(label,fn){try{const {ok,actual}=await fn();console.log((ok?'PASS ':'FAIL ')+label+' '+JSON.stringify(actual));ok?pass++:fail++}catch(e){console.log('ERROR '+label+' '+e.stack);fail++}}
(async()=>{
  await test('K01 saving a new note, changing it, and resolving versions preserves all distinct stored records',async()=>{
    const w=world(),a=w.device(),b=w.device();
    await a.store.save(note());await b.store.save(note('one','Second version'));
    const l=await a.store.list(),pick=l[0].__conflict.find(x=>x.state.note==='Second version');
    await a.store.keepVersion(l[0],pick.id);
    await a.store.change((await a.store.list())[0],{note:'Changed after choice'});
    const visible=(await b.store.list())[0],words=recordWords(w);
    return {ok:visible.note==='Changed after choice'&&['First version','Second version','Changed after choice'].every(x=>words.includes(x)),actual:{visible:visible.note,words}};
  });
  await test('K02 deleting a waiting-only note hides it without destroying the only saved-on-device copy',async()=>{
    const w=world(),a=w.device(),n=note('one','Only waiting copy');
    w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary')};
    const attempted=await result(a.store.save(n));a.core.queuePut(n);
    w.beforePut=null;
    const q=a.core.withQueued(await a.store.list())[0],preparedBefore=prepWords(a.local);
    const removed=await result(a.store.remove(q));
    // Actual core deletes its queue entry on successful remove; reproduce that exact action.
    // Direct test of the store's outbox: the queue is deliberately not counted after its removal.
    a.core.queueDrop(q.id);
    const preparedAfter=prepWords(a.local),stored=recordWords(w);
    return {ok:!((await a.store.list()).length)&&(preparedAfter.includes(n.note)||stored.includes(n.note)),actual:{attempted,removed,preparedBefore,preparedAfter,stored}};
  });
  await test('K03 a distinct local waiting version is not silently hidden after another device deletes the note',async()=>{
    const w=world(),a=w.device(),b=w.device(),n=note('one','Unseen device A words');
    w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary')};
    const tried=await result(a.store.save(n));a.core.queuePut(n);
    w.beforePut=null;await b.store.save(note('one','Device B words'));await b.store.remove((await b.store.list())[0]);
    await a.core.retryQueue();const list=await a.store.list(),held=await a.store.heldChanges();
    const box=element('div');a.core.renderSaved(box,a.core.withQueued(list),'');
    const labels=texts(box),hasReview=labels.some(t=>t.includes('held for your review'));
    return {ok:held.some(x=>x.state?.note===n.note)&&hasReview,actual:{tried,localPrepared:prepWords(a.local),held:held.map(h=>h.state?.note),hasReview,labels}};
  });
  await test('K04 incomplete first save, then a different device deletes its own copy: unseen queued version must survive the retry',async()=>{
    const w=world(),a=w.device(),b=w.device(),n=note('one','Unseen queued text');
    w.complete=false;const tried=await result(a.store.save(n));const queued=a.core.queuePut(n);
    const before={queue:a.core.queueAll().map(x=>x.note.note),prepared:prepWords(a.local)};
    w.complete=true;await b.store.save(note('one','Different device copy'));await b.store.remove((await b.store.list())[0]);
    await a.core.retryQueue();const after={queue:a.core.queueAll().map(x=>x.note.note),prepared:prepWords(a.local),stored:recordWords(w)};
    return {ok:[...after.queue,...after.prepared,...after.stored].includes(n.note),actual:{tried,queued,before,after}};
  });
  await test('K05 interrupted restoration of a two-version backup resumes the missing second version',async()=>{
    const source=world(),a=source.device();await a.store.save(note('one','Backup version A'));await a.store.save(note('one','Backup version B'));
    const exported=await a.api.exportZip();
    const target=world(),b=target.device();
    // An actual successful read-back for the first version, but the next LIST says incomplete.
    target.afterPut=async k=>{if(k.startsWith('chg-'))target.complete=false};
    const first=await result(b.api.restoreZip(exported));
    target.complete=true;target.afterPut=null;
    const repeated=await result(b.api.restoreZip(exported));
    const stored=recordWords(target);
    return {ok:stored.includes('Backup version A')&&stored.includes('Backup version B'),actual:{first,repeated,stored,prepared:prepWords(b.local)}};
  });
  await test('K06 complete restore with both versions, then repeated restore, preserves both versions and adds nothing on repeat',async()=>{
    const source=world(),a=source.device();await a.store.save(note('one','Backup A'));await a.store.save(note('one','Backup B'));
    const exported=await a.api.exportZip(),target=world(),b=target.device();
    const restored=await result(b.api.restoreZip(exported)),beforeRepeat=recordWords(target),repeated=await result(b.api.restoreZip(exported));
    const stored=recordWords(target);
    return {ok:stored.length===beforeRepeat.length&&stored.includes('Backup A')&&stored.includes('Backup B'),actual:{restored,repeated,stored,extraSnapshot:stored.length>2}};
  });
  await test('K07 deletion and restore from backup do not resurrect a deleted note; records remain',async()=>{
    const w=world(),a=w.device();await a.store.save(note());const backup=await a.api.exportZip();
    await a.store.remove((await a.store.list())[0]);const restored=await result(a.api.restoreZip(backup));
    const visible=await a.store.list(),stored=recordWords(w);
    return {ok:visible.length===0&&stored.includes('First version')&&restored.includes('had been deleted'),actual:{restored,visible:visible.length,stored}};
  });
  await test('K08 incomplete listing refuses a change and deletion, then completed listing recovers the intact note',async()=>{
    const w=world(),a=w.device();await a.store.save(note());const screen=(await a.store.list())[0];w.complete=false;
    const change=await result(a.store.change(screen,{note:'Changed'})),remove=await result(a.store.remove(screen));
    const hidden=(await a.store.list()).length;w.complete=true;const after=await a.store.list();
    return {ok:!!change.error&&!!remove.error&&hidden===0&&after[0].note==='First version',actual:{change,remove,hidden,after:after.map(x=>x.note)}};
  });
  await test('K09 failed second version retries and appears beside the first version',async()=>{
    const w=world(),a=w.device();await a.store.save(note());w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary')};
    const failed=await result(a.store.save(note('one','Retry version')));w.beforePut=null;await a.store.retryPictures();
    const l=await a.store.list(),words=recordWords(w);
    return {ok:words.includes('Retry version')&&l[0].__conflict?.length===2,actual:{failed,words,versions:l[0].__conflict?.length}};
  });
  console.log('TOTAL '+pass+' passed, '+fail+' failed.');process.exitCode=fail?1:0;
})().catch(e=>{console.error(e);process.exitCode=2});
