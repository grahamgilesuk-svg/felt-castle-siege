// Independent fix checks for Kit 0.4.1, commit 7964e54.
// Run from the repository root: node /path/to/feedback-kit-0.4.1-independent-breaking.cjs
// No live store, no real information, no edits to the product. Tests use actual engine
// and store-interface files; a controlled last-writer-wins stand-in supplies storage.
// A PASS means the required outcome occurred, not merely that the failure was reproduced.
'use strict';
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const R = require(path.resolve('dev/feedback-kit/revlog.js'));
const engineSource = fs.readFileSync('dev/feedback-kit/revlog.js','utf8');
const storeSource = fs.readFileSync('dev/feedback-kit/store-revlog.js','utf8');
const pause = () => { let release, entered; const reached = new Promise(r => entered = r); const wait = new Promise(r => release = r); return { reached, release, hold: async () => {entered(); await wait;} }; };
const error = code => Object.assign(new Error(code),{code});
const result = async p => { try { return await p; } catch(e) { return {error:e.code||e.message}; } };
const note = (id='one', words='Original words') => ({format:'1',id,revision:1,note:words,status:'waiting',created:'2026-01-01T00:00:00Z',waypoint:{screen:'Test screen'},history:[]});
const view = async (e,id='one') => (await e.read()).notes[id];
const body = t => JSON.parse(JSON.parse(t).b);
const allChanges = (w,id='one') => [...w.records].filter(([k])=>k.startsWith('chg-'+id+'-')).map(([k,t])=>({name:k,body:body(t),text:t}));
function memory() {
  const m = new Map();
  return { m, get length(){return m.size;},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k) };
}
function world() {
  const w = {records:new Map(),files:new Set(),complete:true,count:0,max:25000,local:[],writes:[]};
  w.adapter = {
    limit:{records:25000},
    get:async k=>w.records.get(k)??null,
    list:async ()=>({complete:w.complete,items:[...w.records].filter(([k])=>!w.hidden?.(k)).map(([name,text])=>({name,text}))}),
    put:async (k,t)=>{if(w.beforePut)await w.beforePut(k,t); const previous=w.records.get(k); if(previous===undefined&&w.records.size>=w.max)throw error("full"); w.records.set(k,t); w.writes.push({k,previous,t});},
    del:async k=>{if(w.beforeDel)await w.beforeDel(k);w.records.delete(k);}
  };
  w.pictures = {
    upload:async ()=>{const id='pic'+(++w.count);w.files.add(id);return id;},
    list:async()=>[...w.files],
    remove:async id=>{if(w.beforePictureRemove)await w.beforePictureRemove(id);if(!w.ignorePictureRemove)w.files.delete(id);return {deleted:!w.ignorePictureRemove};},
    url:id=>'https://example.invalid/picture/'+id
  };
  w.device=(opts={})=>{
    const local=opts.local||memory();w.local.push(local);
    const window={localStorage:local,crypto:globalThis.crypto};
    const ctx=vm.createContext({window,crypto:globalThis.crypto,TextEncoder,console,setTimeout,clearTimeout});
    vm.runInContext(engineSource,ctx);vm.runInContext(storeSource,ctx);
    const st=window.FeedbackKitRevStore.make({settings:{appId:'test',pictureWaitMs:50},records:w.adapter,pictures:opts.noPictures?null:w.pictures,legacy:opts.legacy||null});
    return st;
  };
  w.engine=()=>R.makeEngine(w.adapter);
  return w;
}
async function create(e,id='one',state=note(id)){
  const c=await e.createNote(state,id);await e.sendPlaceholder(c.placeholder);
  if(await e.send(c.change)!=='saved')throw Error('fixture did not save');
  return c;
}
async function edit(e,id,state){
  const p=await e.prepareChange(id,state,await view(e,id));
  if(await e.send(p)!=='saved')throw Error('fixture edit did not save');
  return p;
}
let pass=0,fail=0;
async function test(label,fn){
  try { const {ok,actual}=await fn(); console.log((ok?'PASS ':'FAIL ')+label+' '+JSON.stringify(actual));ok?pass++:fail++; }
  catch(e){console.log('ERROR '+label+' '+e.stack);fail++;}
}
(async()=>{
  await test('J01 replacement for I06: two genuine different records under one change ID, overlapping writes',async()=>{
    const w=world(),a=w.engine(),b=w.engine();await create(a);const base=await view(a);
    const p=await a.prepareChange('one',note('one','Device A'),base);
    const bb={...p.body,state:note('one','Device B')};const q=await R.seal(bb);
    const ga=pause(),gb=pause();
    w.beforePut=async k=>{if(k===p.name)await ga.hold();if(k===q.name)await gb.hold();};
    const pa=a.send(p),pb=b.send(q);await Promise.all([ga.reached,gb.reached]);ga.release();const oa=await pa;gb.release();const ob=await pb;
    const v=await view(a);
    return {ok:p.name!==q.name&&oa==='saved'&&ob==='saved'&&w.records.get(p.name)===p.text&&w.records.get(q.name)===q.text&&v.status==='withheld',actual:{differentNames:p.name!==q.name,oa,ob,status:v.status,reasons:v.reasons,words:allChanges(w).map(x=>x.body.state.note)}};
  });
  await test('J02 replacement for I06: mismatched name refused without entering write',async()=>{
    const w=world(),a=w.engine();await create(a);const p=await a.prepareChange('one',note('one','A'),await view(a));
    const q=await R.seal({...p.body,state:note('one','B')});
    const oa=await a.send(p);const writes=w.writes.length;
    const ob=await a.send({...q,name:p.name});
    return {ok:oa==='saved'&&ob==='invalid record'&&w.writes.length===writes&&w.records.get(p.name)===p.text,actual:{oa,ob,additionalWrites:w.writes.length-writes}};
  });
  await test('J03 copied screen note: loss of invisible approval list must not destroy unseen revision',async()=>{
    const w=world(),a=w.device(),b=w.device();await a.save(note());
    const original=(await a.list())[0],copied=JSON.parse(JSON.stringify(original));
    await b.change((await b.list())[0],{note:'Unseen words'});
    const unseen=allChanges(w).find(x=>x.body.state.note==='Unseen words');
    const out=await result(a.remove(copied));await b.list();const held=await b.heldChanges();
    return {ok:w.records.get(unseen.name)===unseen.text&&held.some(x=>x.state?.note==='Unseen words'),actual:{approvalSurvivedCopy:!!copied.__seen,out,held:held.map(h=>h.state?.note)}};
  });
  await test('J04 existing 0.4 saved record after upgrade remains readable with its original words',async()=>{
    const w=world(),a=w.engine();const p=await a.prepareChange('one',note('one','Previously saved in 0.4'),null);
    // 0.4 sealed bodies are identical but names had no fingerprint suffix.
    const oldName='chg-'+p.body.note+'-'+p.body.id;await w.adapter.put(oldName,p.text);
    const store=w.device(),l=await store.list();
    return {ok:l.some(n=>n.note==='Previously saved in 0.4'),actual:{stored:w.records.has(oldName),visible:l.map(n=>n.note),health:store.health()}};
  });
  await test('J05 previously prepared 0.4 save after upgrade retries successfully and preserves exact words',async()=>{
    const w=world(),a=w.engine(),local=memory();const c=await a.createNote(note('one','Queued before upgrade'),'one');
    const old={...c.change,name:'chg-'+c.change.body.note+'-'+c.change.body.id};
    local.setItem('feedbackkit-prep-test-one',JSON.stringify({ph:c.placeholder,change:old}));
    const store=w.device({local});await store.retryPictures();const out=await result(store.save(note('one','Queued before upgrade')));const l=await store.list();
    return {ok:l.some(n=>n.note==='Queued before upgrade'),actual:{out,visible:l.map(n=>n.note),localPrepared:!!local.getItem('feedbackkit-prep-test-one')}};
  });
  await test('J06 first prepared copy fails before initial save; second distinct copy must not acknowledge the first instead',async()=>{
    const w=world(),a=w.device();w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary');};
    const first=await result(a.save(note('one','First pending words')));w.beforePut=null;
    const second=await result(a.save(note('one','Second pending words')));
    const stored=allChanges(w).map(x=>x.body.state.note);
    return {ok:!!second.error||stored.includes('Second pending words'),actual:{first,second,stored}};
  });
  await test('J07 temporary failure of second-version preparation: background retry actually saves it',async()=>{
    const w=world(),a=w.device();await a.save(note());
    w.beforePut=async(k,t)=>{if(k.startsWith('chg-')&&body(t).state.note==='Pending second version')throw error('temporary');};
    const first=await result(a.save(note('one','Pending second version')));w.beforePut=null;
    await a.retryPictures();const stored=allChanges(w).map(x=>x.body.state.note);
    return {ok:stored.includes('Pending second version'),actual:{first,stored,prepared:[...w.local[0].m.keys()].filter(k=>k.startsWith('feedbackkit-prep'))}};
  });
  await test('J08 local waiting copy with unseen words survives deleting a different visible version',async()=>{
    const w=world(),local=memory(),a=w.device({local}),b=w.device();
    w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary');};
    const waiting=await result(a.save(note('one','Unseen local words')));w.beforePut=null;
    await b.save(note('one','Other device words'));const seen=(await a.list())[0];
    const out=await result(a.remove(seen));await a.list();const held=await a.heldChanges();
    const localWords=[...local.m.values()].some(v=>v.includes('Unseen local words'));
    const stored=allChanges(w).some(x=>x.body.state.note==='Unseen local words');
    return {ok:localWords||stored||held.some(h=>h.state?.note==='Unseen local words'),actual:{waiting,out,localWords,stored,held:held.map(h=>h.state?.note)}};
  });
  await test('J09 B11 via two actual store clients (not a direct database writer)',async()=>{
    const w=world(),a=w.device(),b=w.device();
    await a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'});
    const first=(await a.list())[0],pid=first.pictureId;
    const gate=pause();w.beforePictureRemove=async id=>{if(id===pid)await gate.hold();};
    const removing=result(a.remove(first));await gate.reached;
    const save=await result(b.save({...note('two','Copied picture reference'),pictureId:pid,pictureStatus:'captured'}));
    gate.release();const deletion=await removing;const fresh=w.device();const linked=(await fresh.list()).find(n=>n.id==='two');
    return {ok:!!save.error||!linked||w.files.has(linked.pictureId),actual:{save,deletion,linked:linked?.pictureId,pictureExists:w.files.has(pid),freshDeviceFaults:fresh.health().faults}};
  });
  await test('J10 background picture tidy must confirm actual picture deletion before dropping claim',async()=>{
    const w=world(),a=w.engine(),b=w.device();const c=await create(a);
    w.files.add('duplicate');await a.claimPicture('one',c.change.body.id,'duplicate');
    // A different linked picture makes the first claim eligible for tidy.
    w.files.add('kept');await edit(a,'one',{...note(),pictureId:'kept',pictureChange:c.change.body.id});
    w.ignorePictureRemove=true;await b.retryPictures();
    const claim=[...w.records.keys()].some(k=>k.startsWith('pic-')&&k.endsWith('-duplicate'));
    return {ok:!w.files.has('duplicate')||claim,actual:{stillExists:w.files.has('duplicate'),claimPreserved:claim}};
  });
  await test('J11 withheld note with duplicate change ID must preserve pictures from both versions',async()=>{
    const w=world(),a=w.engine(),b=w.device();const c=await create(a);
    const p=await a.prepareChange('one',{...note('one','First version'),pictureId:'first-pic',pictureChange:c.change.body.id},await view(a));
    const q=await R.seal({...p.body,state:{...note('one','Other version'),pictureId:'second-pic',pictureChange:c.change.body.id}});
    w.files.add('first-pic');w.files.add('second-pic');
    await a.send(p);await a.send(q);
    // Make the hidden version's claim eligible via other note that is deleted, or via abandonment.
    await a.claimPicture('one',q.body.id,'second-pic');await a.abandon(q.body.id);
    await b.retryPictures();const v=await view(a);
    return {ok:w.files.has('first-pic')&&w.files.has('second-pic'),actual:{status:v.status,pictures:[...w.files],bothRecords:w.records.has(p.name)&&w.records.has(q.name)}};
  });
  await test('J12 stale held picture from rejected branch must not attach to chosen different version',async()=>{
    const w=world(),a=w.device(),b=w.device();const gate=pause();
    const upload=w.pictures.upload;w.pictures.upload=async()=>{await gate.hold();return upload();};
    const saving=result(a.save({...note('one','Version with picture'),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'}));await gate.reached;
    await b.save(note('one','Chosen version without picture'));
    const current=(await b.list())[0],chosen=current.__conflict.find(c=>c.state.note==='Chosen version without picture').id;
    const keep=await b.keepVersion(current,chosen);gate.release();await saving;await a.retryPictures();
    const final=(await b.list())[0];return {ok:!final.pictureId,actual:{keep,words:final.note,attached:final.pictureId}};
  });
  await test('J13 incomplete listing cannot permit private-detail removal and physical destruction',async()=>{
    const w=world(),a=w.engine();const c=await create(a);const seen=await view(a);w.complete=false;
    const out=await result(a.removeDetail(seen,note('one','Clean words'),[c.change.body.id]));
    return {ok:w.records.has(c.change.name),actual:{out,originalPresent:w.records.has(c.change.name)}};
  });
  await test('J14 missing parent: withheld state must stop destructive cleanup',async()=>{
    const w=world(),a=w.engine();const c=await create(a);
    const middle=await edit(a,'one',note('one','Middle'));
    const latest=await edit(a,'one',note('one','Latest'));
    await a.deleteNote(await view(a));await w.adapter.del(middle.name);
    const v=await view(a);const out=await a.cleanup('one');
    return {ok:w.records.has(c.change.name)&&w.records.has(latest.name),actual:{status:v.status,reasons:v.reasons,out,firstPresent:w.records.has(c.change.name),latestPresent:w.records.has(latest.name)}};
  });
  await test('J15 removal: later device cannot use previously held review after listing becomes incomplete',async()=>{
    const w=world(),a=w.engine(),b=w.device();const c=await create(a);const seen=await view(a);
    const late=await edit(a,'one',note('one','Unseen words held for review'));
    await a.deleteNote(seen);await b.list();w.complete=false;
    const held=await b.heldChanges();
    return {ok:!held.some(h=>h.state?.note==='Unseen words held for review'),actual:{listingComplete:w.complete,held:held.map(h=>h.state?.note),stored:w.records.has(late.name)}};
  });
  await test('J16 exported/edited picture must not trust a stale picture fingerprint',async()=>{
    const w=world(),a=w.device(),b=w.device();await a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'});
    const copy=JSON.parse(JSON.stringify((await a.list())[0]));delete copy.pictureId;
    copy.picture='data:image/jpeg;base64,AQ==';const out=await result(b.save(copy));
    return {ok:!!out.error||w.files.size===2,actual:{out,pictures:[...w.files],hasSuppliedHash:!!copy.pictureHash}};
  });
  await test('J17 normal store save must not publish a stale draft when old deletion listing fails',async()=>{
    const w=world(),a=w.device({legacy:{notes:async()=>[],deleted:async()=>{throw error('temporary');}}});
    const out=await result(a.save(note('one','Previously deleted in older kit')));
    return {ok:!!out.error&&!allChanges(w).length,actual:{out,stored:allChanges(w).map(x=>x.body.state.note)}};
  });
  await test('J18 deleted note with held change: late picture job must keep accessible evidence, not drop its only local copy',async()=>{
    const w=world(),local=memory(),a=w.device({local}),b=w.device();const gate=pause(),upload=w.pictures.upload;
    w.pictures.upload=async()=>{await gate.hold();return upload();};
    const start=result(a.save({...note('one','Unseen note with pending picture'),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'}));await gate.reached;
    // Deleting device never saw the change: deletion closes but cannot approve it.
    const out=await result(b.remove(note('one','Earlier copy')));gate.release();await start;await a.retryPictures();await a.list();
    const held=await a.heldChanges();const job=[...local.m.keys()].some(k=>k.startsWith('feedbackkit-pics'));
    const claim=[...w.records.keys()].some(k=>k.startsWith('pic-'));
    return {ok:job||claim||held.some(h=>h.state?.pictureId),actual:{out,held:held.map(h=>({words:h.state?.note,pictureId:h.state?.pictureId})),localJob:job,claim,pictures:[...w.files]}};
  });
  await test('J19 exported conflict restored into another empty store preserves all the exported versions',async()=>{
    const w=world(),a=w.device(),b=w.device();await a.save(note('one','Version one'));await b.save(note('one','Version two'));
    const listed=(await a.list())[0];
    // Exactly the JSON projection used by buildZip, and the save path used by restoreBytes.
    // No browser is needed to test whether the storage interface preserves the supplied branches.
    const exported=JSON.parse(JSON.stringify(listed));delete exported.pictureId;
    const fresh=world(),c=fresh.device();const out=await result(c.save(exported));
    const words=allChanges(fresh).map(x=>x.body.state.note);
    return {ok:!!out.error||words.includes('Version one')&&words.includes('Version two'),actual:{exportedVersions:exported.__conflict.map(h=>h.state.note),out,restoredWords:words}};
  });
  await test('J20 a removed but physically retained old record cannot be acknowledged as an already-saved queued version',async()=>{
    const w=world(),a=w.engine(),b=w.device();const c=await create(a,'one',note('one','Removed words'));
    w.beforeDel=async k=>{if(k===c.change.name)throw error('temporary');};
    const removal=await a.removeDetail(await view(a),note('one','Clean words'),[c.change.body.id]);
    const out=await result(b.save(note('one','Removed words')));const l=await b.list();
    return {ok:!!out.error,actual:{removal,out,visible:l.map(n=>n.note),oldBytesRemain:w.records.has(c.change.name)}};
  });
  await test('J21 returning device: old prepared note cannot be sent by background retry after legacy deletion',async()=>{
    const w=world(),local=memory(),a=w.device({local});w.beforePut=async k=>{if(k.startsWith('chg-'))throw error('temporary');};
    const waiting=await result(a.save(note('one','Old local words')));w.beforePut=null;
    const b=w.device({local,legacy:{notes:async()=>[],deleted:async()=>['one']}});
    await b.retryPictures();const l=await b.list();
    return {ok:!allChanges(w).length&&!!local.getItem('feedbackkit-prep-test-one'),actual:{waiting,stored:allChanges(w).map(x=>x.body.state.note),visible:l.map(n=>n.note),localPrepared:!!local.getItem('feedbackkit-prep-test-one')}};
  });
  console.log('TOTAL '+pass+' passed, '+fail+' failed.');
  process.exitCode=fail?1:0;
})().catch(e=>{console.error(e);process.exitCode=2;});
