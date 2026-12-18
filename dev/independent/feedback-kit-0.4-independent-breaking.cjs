// Independent saving tests for Kit 0.4, commit 5345af3.
// Run from the repository root: node /path/to/feedback-kit-0.4-independent-breaking.cjs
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
  await test('I01 A1 engine: unseen revision 6 survives byte-for-byte',async()=>{
    const w=world(),a=w.engine(),b=w.engine(); await create(a);
    for(let i=2;i<=5;i++)await edit(a,'one',note('one','Revision '+i));
    const seen=await view(b);
    const words='  Revision 6: exact words, café, two  spaces. ';
    const p=await edit(a,'one',note('one',words));
    await b.deleteNote(seen);await b.cleanup('one');
    const third=w.device();await third.list();const held=await third.heldChanges();
    return {ok:w.records.get(p.name)===p.text&&held.some(x=>x.state?.note===words),actual:{stored:w.records.get(p.name)===p.text,held:held.map(x=>x.state?.note)}};
  });
  await test('I02 A1 actual store: delete from a screen showing revision 5, unseen revision 6 must survive',async()=>{
    const w=world(),a=w.device(),b=w.device();await a.save(note());
    for(let i=2;i<=5;i++)await a.change((await a.list())[0],{note:'Revision '+i});
    const seen=(await b.list())[0];
    const words='  Revision 6: unseen exact words. ';
    await a.change((await a.list())[0],{note:words});
    const p=allChanges(w).find(x=>x.body.state.note===words);
    const out=await result(b.remove(seen));const third=w.device();const visible=await third.list();const held=await third.heldChanges();
    return {ok:w.records.get(p.name)===p.text&&!visible.length&&held.some(x=>x.state?.note===words),actual:{out,stored:w.records.has(p.name),visible:visible.length,held:held.map(x=>x.state?.note)}};
  });
  await test('I03 A2 delayed placeholder after confirmed full-store deletion cannot revive note',async()=>{
    const w=world(),a=w.engine();const c=await create(a);w.max=2;const gate=pause();
    w.beforePut=async k=>{if(k===c.placeholder.name)await gate.hold();};
    const delayed=w.adapter.put(c.placeholder.name,c.placeholder.text);await gate.reached;
    await a.deleteNote(await view(a));await a.cleanup('one');gate.release();await delayed;
    const v=await view(w.engine());return {ok:!!v.deleted&&!v.current,actual:{status:v.status,placeholder:v.placeholder}};
  });
  await test('I04 B5 fresh device: missing only deletion record, listing explicitly incomplete',async()=>{
    const w=world(),a=w.engine();await create(a);await a.deleteNote(await view(a));
    w.hidden=k=>k.startsWith('del-');w.complete=false;
    const fresh=w.device(),l=await fresh.list();
    return {ok:!l.length,actual:{visible:l.length,health:fresh.health()}};
  });
  await test('I05 B5 fresh device: same hidden deletion but listing falsely claims complete (documented platform limit)',async()=>{
    const w=world(),a=w.engine();await create(a);await a.deleteNote(await view(a));w.hidden=k=>k.startsWith('del-');
    const fresh=w.device(),l=await fresh.list();
    return {ok:!l.length,actual:{visible:l.map(n=>n.note),complete:!fresh.health().incomplete}};
  });
  await test('I06 B9 simultaneous same ID, different sealed bytes: neither acknowledged copy can disappear',async()=>{
    const w=world(),a=w.engine(),b=w.engine();await create(a);const base=await view(a);
    const p=await a.prepareChange('one',note('one','Device A'),base);
    const secondBody={...p.body,state:note('one','Device B')};const s=await R.seal(secondBody);
    const q={name:p.name,body:secondBody,text:s.text,fp:s.fp};
    const gateA=pause(),gateB=pause();
    w.beforePut=async (k,t)=>{if(k===p.name)await (t===p.text?gateA:gateB).hold();};
    const pa=a.send(p),pb=b.send(q);await Promise.all([gateA.reached,gateB.reached]);
    gateA.release();const outA=await pa;gateB.release();const outB=await pb;
    const data=allChanges(w).map(x=>x.body.state.note);
    return {ok:!(outA==='saved'&&outB==='saved')||data.includes('Device A')&&data.includes('Device B'),actual:{outA,outB,data,replacements:w.writes.filter(x=>x.previous&&x.previous!==x.t).length}};
  });
  await test('I07 A5 incomplete listing must prevent sending prepared information',async()=>{
    const w=world(),a=w.engine();await create(a);const p=await a.prepareChange('one',note('one','Offline draft'),await view(a));w.complete=false;
    const out=await result(a.send(p));return {ok:!w.records.has(p.name),actual:{out,landed:w.records.has(p.name)}};
  });
  await test('I08 A1 late initial write after deletion, same device; actual store and explicit barrier',async()=>{
    const w=world(),a=w.device();const gate=pause();
    w.beforePut=async k=>{if(k.startsWith('chg-'))await gate.hold();};
    const save=result(a.save(note()));await gate.reached;
    const removed=await result(a.remove(note()));gate.release();const saved=await save;
    await a.retryPictures();const l=await a.list();
    return {ok:!l.length,actual:{removed,saved,visible:l.map(n=>n.note),records:[...w.records.keys()]}};
  });
  await test('I08b A1 delete before the first placeholder arrives: successful deletion cannot revive',async()=>{
    const w=world(),a=w.device();const gate=pause();
    w.beforePut=async k=>{if(k.startsWith('ph-'))await gate.hold();};
    const saving=result(a.save(note()));await gate.reached;
    const removed=await result(a.remove(note()));gate.release();const saved=await saving;
    await a.retryPictures();const l=await a.list();
    return {ok:removed.error||!l.length,actual:{removed,saved,visible:l.map(n=>n.note)}};
  });
  await test('I09 B11 another note attaches a picture while the first note is being deleted',async()=>{
    const w=world(),a=w.device(),b=w.engine();
    await a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'});
    const first=(await a.list())[0],pid=first.pictureId;if(!pid)throw Error('no saved picture');
    const gate=pause();w.beforePictureRemove=async id=>{if(id===pid)await gate.hold();};
    const removing=result(a.remove(first));await gate.reached;
    await create(b,'two',{...note('two','New reference'),pictureId:pid,pictureStatus:'captured'});
    gate.release();const out=await removing;const l=await a.list(),second=l.find(n=>n.id==='two');
    return {ok:!!second&&w.files.has(pid),actual:{out,newReference:second?.pictureId,pictureExists:w.files.has(pid)}};
  });
  await test('I10 A1 picture belonging to an unseen held change must survive later tidy',async()=>{
    const w=world(),a=w.engine(),b=w.device();await create(a);
    const before=await view(a);w.files.add('held-pic');
    const p=await edit(a,'one',{...note('one','Unseen with picture'),pictureId:'held-pic'});
    await a.claimPicture('one',p.body.id,'held-pic');await a.deleteNote(before);await a.cleanup('one');
    await b.retryPictures();await b.list();const held=await b.heldChanges();
    return {ok:w.files.has('held-pic')&&held.some(x=>x.state?.pictureId==='held-pic'),actual:{pictureExists:w.files.has('held-pic'),held:held.map(x=>x.state?.note)}};
  });
  await test('I11 picture deletion that returns success without removing file must not report full deletion',async()=>{
    const w=world(),a=w.device();await a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'});
    const n=(await a.list())[0];w.ignorePictureRemove=true;const out=await result(a.remove(n));
    return {ok:!w.files.has(n.pictureId)||out.error==='partial',actual:{out,pictureExists:w.files.has(n.pictureId),claims:[...w.records.keys()].filter(k=>k.startsWith('pic-'))}};
  });
  await test('I12 legacy deleted ID must remain deleted, including delayed old save',async()=>{
    const w=world(),a=w.device({legacy:{notes:async()=>[],deleted:async()=>['one']}});await a.list();
    const marked=await a.isDeleted('one');const out=await result(a.save(note()));const l=await a.list();
    return {ok:marked&&!l.length,actual:{marked,out,visible:l.map(n=>n.note)}};
  });
  await test('I13 legacy migration failing after placeholder: old note remains visible and migration resumes',async()=>{
    const w=world(),a=w.device({legacy:{notes:async()=>[note()],deleted:async()=>[]}});
    let refused=true;w.beforePut=async k=>{if(k.startsWith('chg-')&&refused)throw error('temporary');};
    await a.list();await new Promise(r=>setTimeout(r,100));const during=await a.list();refused=false;
    await a.retryPictures();await new Promise(r=>setTimeout(r,100));const after=await a.list();
    return {ok:during.some(n=>n.note==='Original words')&&after.some(n=>n.note==='Original words'),actual:{during:during.map(n=>n.note),after:after.map(n=>n.note)}};
  });
  await test('I14 two different same-length waiting changes cannot share a prepared record',async()=>{
    const w=world(),a=w.device();await a.save(note());
    w.beforePut=async(k,t)=>{if(k.startsWith('chg-')&&body(t).state.note==='AAAA')throw error('temporary');};
    const first=await result(a.save(note('one','AAAA')));
    w.beforePut=null;const second=await result(a.save(note('one','BBBB')));
    const words=allChanges(w).map(x=>x.body.state.note);
    return {ok:words.includes('BBBB'),actual:{first,second,words}};
  });
  await test('I15 owner resolves two visible versions; unseen third version remains unresolved',async()=>{
    const w=world(),a=w.engine(),b=w.device();await create(a);const base=await view(a);
    for(const words of ['Branch A','Branch B']){const p=await a.prepareChange('one',note('one',words),base);await a.send(p);}
    const old=(await b.list())[0],chosen=old.__conflict[0].id;
    const late=await a.prepareChange('one',note('one','Unseen third branch'),base);await a.send(late);
    const out=await result(b.keepVersion(old,chosen));const v=await view(a);
    return {ok:v.status==='conflict'&&v.heads.some(h=>h.id===late.body.id)||!!out.error,actual:{out,status:v.status,heads:v.heads.map(h=>h.state.note),thirdStillStored:w.records.has(late.name)}};
  });
  await test('I16 A7 removal followed by older queued note must never make removed words visible',async()=>{
    const w=world(),a=w.engine(),b=w.device();const c=await create(a,'one',note('one','PRIVATE-FICTION'));
    await a.removeDetail(await view(a),note('one','Clean text'),[c.change.body.id]);
    const out=await result(b.save(note('one','PRIVATE-FICTION')));const l=await b.list();
    const words=l.flatMap(n=>[n.note,...(n.__conflict||[]).map(c=>c.state.note)]);
    return {ok:!words.includes('PRIVATE-FICTION'),actual:{out,words}};
  });
  await test('I17 failed record fingerprint: no destructive cleanup while uncertain',async()=>{
    const w=world(),a=w.engine();const c=await create(a);
    await a.deleteNote(await view(a));const corrupt='chg-one-corrupt';w.records.set(corrupt,'not a valid record');
    const before=w.records.get(c.change.name);const v=await view(a),out=await a.cleanup('one');
    return {ok:w.records.get(c.change.name)===before,actual:{status:v.status,out,originalPresent:w.records.has(c.change.name)}};
  });
  await test('I18 same note words but different pictures must not be called an identical save',async()=>{
    const w=world(),a=w.device(),b=w.device();await a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'});
    const out=await result(b.save({...note(),picture:'data:image/jpeg;base64,AQ==',pictureStatus:'captured'}));
    const l=await b.list();
    return {ok:!!out.error||w.files.size===2,actual:{out,files:[...w.files],current:l[0]?.pictureId}};
  });
  await test('I19 a late uploaded picture for one branch must not resolve an unseen conflicting branch',async()=>{
    const w=world(),a=w.device(),e=w.engine();const gate=pause();
    const upload=w.pictures.upload;w.pictures.upload=async()=>{await gate.hold();return upload();};
    const saving=result(a.save({...note(),picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'}));await gate.reached;
    const base=await view(e);for(const words of ['Edit A','Edit B']){const p=await e.prepareChange('one',note('one',words),base);await e.send(p);}
    gate.release();await saving;await a.retryPictures();const v=await view(e);
    return {ok:v.status==='conflict'&&v.heads.some(h=>h.state.note==='Edit A')&&v.heads.some(h=>h.state.note==='Edit B'),actual:{status:v.status,heads:v.heads.map(h=>h.state.note),records:allChanges(w).map(x=>x.body.state.note)}};
  });
  console.log('TOTAL '+pass+' passed, '+fail+' failed (including the explicitly documented platform limit I05).');
  process.exitCode=fail?1:0;
})().catch(e=>{console.error(e);process.exitCode=2;});
