// Narrow follow-up: K02 and K04 edge cases on kit 0.5.1, commit e7ba768.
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
function memory(limit=Infinity){const m=new Map();return {m,get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>{v=String(v);const copy=new Map(m);copy.set(k,v);const size=[...copy].reduce((n,[k,v])=>n+k.length+v.length,0);if(size>limit)throw error('QuotaExceededError');m.set(k,v)},removeItem:k=>m.delete(k)}}
function element(tag){
  return {tag,children:[],style:{},attrs:{},textContent:'',classList:{contains:()=>false,toggle(){}},
    appendChild(x){this.children.push(x);return x},setAttribute(k,v){this.attrs[k]=v},addEventListener(){},scrollIntoView(){},querySelector(){return null}};
}
function texts(e){return [e.textContent,...e.children.flatMap(texts)].filter(Boolean)}
function world(){
  const w={records:new Map(),complete:true};
  w.adapter={limit:{records:25000},get:async k=>w.records.get(k)??null,
    list:async()=>{if(w.listError)throw error(w.listError);return {complete:w.complete,items:[...w.records].map(([name,text])=>({name,text}))}},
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
  await test('K02a deleting a queued copy after a rejected storage read must hide, not destroy it',async()=>{
    const w=world(),a=w.device(),n=note('one','Waiting copy after connection error');
    // The real Claude connector rejects a failed listing instead of returning complete:false.
    w.listError='temporary';
    const attempted=await result(a.store.save(n)),queued=a.core.queuePut(n);
    if(attempted.error!=='temporary'||!queued)throw Error('fixture failed');
    const before={queue:a.core.queueAll().map(x=>x.note.note),prepared:prepWords(a.local)};
    w.listError=null;
    const q=a.core.withQueued(await a.store.list())[0];
    if(!q?.__queued)throw Error('waiting note not visible');
    const removed=await result(a.store.remove(q));
    // Core's actual delete-success callback drops the queue, as in original K02.
    if(!removed.error)a.core.queueDrop(q.id);
    const reloaded=w.device(a.local);await reloaded.core.retryQueue();
    const after={queue:reloaded.core.queueAll().map(x=>x.note.note),prepared:prepWords(a.local),stored:recordWords(w),held:(await reloaded.store.heldChanges()).map(x=>x.state?.note),visible:(await reloaded.store.list()).map(x=>x.note)};
    const preserved=[...after.queue,...after.prepared,...after.stored,...after.held].includes(n.note);
    return {ok:preserved&&!after.visible.includes(n.note),actual:{attempted,queued,before,removed,after,preserved}};
  });
  await test('K04a a queued copy fitting on a nearly full device must not be dropped when the larger held record cannot fit',async()=>{
    const w=world(),local=memory(1800),a=w.device(local),b=w.device();
    const n=note('one','Unseen version '+ 'x'.repeat(800));
    // Finite device storage: a plain queued note fits, but the expanded prepared record does not.
    w.complete=false;
    const attempted=await result(a.store.save(n)),queued=a.core.queuePut(n);
    const before={queued,queueHasExact:a.core.queueAll().some(x=>x.note.note===n.note),preparedHasExact:prepWords(local).includes(n.note)};
    if(attempted.error!=='temporary'||!before.queued||!before.queueHasExact||before.preparedHasExact)throw Error('quota fixture failed');
    w.complete=true;await b.store.save(note('one','Other device version'));await b.store.remove((await b.store.list())[0]);
    await a.core.retryQueue();
    const during={queueHasExact:a.core.queueAll().some(x=>x.note.note===n.note),heldHasExact:(await a.store.heldChanges()).some(x=>x.state?.note===n.note),preparedHasExact:prepWords(local).includes(n.note)};
    // A reload must preserve anything that was acknowledged as kept on the device.
    const reloaded=w.device(local);await reloaded.core.retryQueue();
    const after={queueHasExact:reloaded.core.queueAll().some(x=>x.note.note===n.note),heldHasExact:(await reloaded.store.heldChanges()).some(x=>x.state?.note===n.note),preparedHasExact:prepWords(local).includes(n.note),storedHasExact:recordWords(w).includes(n.note)};
    return {ok:Object.values(after).some(Boolean),actual:{attempted,before,during,after}};
  });
  await test('K02b a successfully kept deleted waiting copy remains held across retries and reload',async()=>{
    const w=world(),a=w.device(),n=note('one','Held waiting copy');
    w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary')};
    const attempted=await result(a.store.save(n));a.core.queuePut(n);w.beforePut=null;
    const q=a.core.withQueued(await a.store.list())[0];
    const removed=await result(a.store.remove(q));if(!removed.error)a.core.queueDrop(q.id);
    const reloaded=w.device(a.local);await reloaded.core.retryQueue();await reloaded.core.retryQueue();
    const held=(await reloaded.store.heldChanges()).map(x=>x.state?.note),visible=(await reloaded.store.list()).map(x=>x.note);
    return {ok:held.includes(n.note)&&!visible.includes(n.note)&&!recordWords(w).includes(n.note),actual:{attempted,removed,held,visible,stored:recordWords(w)}};
  });
  console.log('TOTAL '+pass+' passed, '+fail+' failed.');process.exitCode=fail?1:0;
})().catch(e=>{console.error(e);process.exitCode=2});
