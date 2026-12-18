// Run from repository root with Node 20+. Uses the actual connectors, no live account.
const vm=require('node:vm'), fs=require('node:fs');
const source=name=>fs.readFileSync('dev/feedback-kit/platform-'+name+'.js','utf8');
const tick=()=>new Promise(r=>setImmediate(r));
const n={id:'one',revision:1,note:'first',status:'waiting',created:'2026-01-01'};
const pic={...n,picture:'data:image/jpeg;base64,AA==',pictureStatus:'captured'};
const key='devnotes/one',mark='devnotes/del-one';
const check=(label,pass,data)=>{console.log(pass?'PASS':'FAIL',label,JSON.stringify(data));if(!pass)process.exitCode=1};
const result=p=>p.then(()=> 'ok',e=>e.code||e.message);
function memory(){
 const map=new Map();
 return {map,get length(){return map.size},key:i=>[...map.keys()][i],
 getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
async function connector(name,localStorage,db,assets){
 let plugin;
 const window={FeedbackKitSettings:{appId:'test'},FeedbackKit:{addPlatform:p=>plugin=p},
 localStorage,navigator:{},claude:{use:async k=>({db,assets}[k]||null)}};
 vm.runInNewContext(source(name),{window,atob,Blob,setTimeout,clearTimeout,console});
 return (await plugin.detect()).store;
}
function world(){
 const w={docs:new Map(),files:new Set(),leases:new Map(),time:0,writes:[],count:0};
 const snap=v=>({exists:v!==undefined,data:()=>structuredClone(v)});
 const assets={list:async()=>({usage:{bytes:0,maxBytes:1,files:0,maxFiles:100}}),
 upload:async()=>{const id='file'+ ++w.count;if(w.upload)await w.upload(id);w.files.add(id);return {id}},
 delete:async id=>{if(w.fileFail)throw {code:'unavailable'};return {deleted:w.files.delete(id)}}};
 w.device=(local=memory())=>{
  let holder;
  const db={collection:()=>({get:async()=>({docs:[...w.docs.values()].map(snap)})}),
  doc:k=>{
   const write=async(op,v)=>{
    if(w.before)await w.before(k,op);
    const l=w.leases.get(key);
    w.writes.push([k,op,!!l&&l.holder===holder&&l.end>w.time]);
    if(op==='delete')return w.docs.delete(k);
    if(op==='update'&&!w.docs.has(k))throw {code:'not_found'};
    if(w.docs.size>=25000&&!w.docs.has(k))throw {code:'quota_exceeded'};
    w.docs.set(k,structuredClone(op==='update'?{...w.docs.get(k),...v}:v));
   };
   return {get:async()=>snap(w.docs.get(k)),set:v=>write('set',v),update:v=>write('update',v),delete:()=>write('delete'),
   acquire:w.noLease?undefined:async a=>{
    if(!(a.ttlMs>=1000&&a.ttlMs<=600000))throw {code:'invalid_argument'};
    holder=a.holder;const l=w.leases.get(k);
    if(w.deny||(l&&l.end>w.time&&l.holder!==holder))return {acquired:false};
    w.leases.set(k,{holder,end:w.time+a.ttlMs});return {acquired:true};
   }};
  }};
  return connector('claude',local,db,w.noAssets?null:assets);
 };
 return w;
}
(async()=>{
 for(const other of [false,true]){
  const w=world(),a=await w.device(),b=other?await w.device():a;
  let resume;
  w.before=(k,op)=>{if(k===key&&op==='set')return new Promise(r=>resume=r)};
  const save=result(a.save(n));await tick();
  if(other)w.time+=16000;
  const remove=result(b.remove(n));await tick();
  resume();const outcomes=await Promise.all([save,remove]);
  const raw=w.docs.has(key),visible=(await b.list()).length;await tick();
  check('19 '+(other?'second device after expiry':'same page')+' deletion',outcomes[1]==='ok'&&!visible&&!w.docs.has(key),{outcomes,raw,visible,afterList:w.docs.has(key)});
 }
 {
  const w=world(),a=await w.device(),b=await w.device();let resume;
  w.before=(k,op)=>{if(k===key&&op==='set'&&!resume)return new Promise(r=>resume=r)};
  const first=result(a.save(n));await tick();w.time=16000;
  await b.save({...n,revision:4,note:'newer',status:'done'});resume();await first;
  check('18/20 delayed write after expiry preserves revision 4',w.docs.get(key).revision===4,[w.docs.get(key),w.writes]);
 }
 {
  const w=world();w.noLease=true;const a=await w.device();
  const res=await result(a.save(n));check('20 missing lease stops creation',!w.docs.size,res);
 }
 {
  const w=world(),a=await w.device();w.deny=true;let beats=0;
  const h=setInterval(()=>beats++,100),start=Date.now();
  const res=await result(a.save(n));clearInterval(h);
  check('20 busy wait yields to other work',res==='busy'&&!w.docs.size&&beats>20,[res,Date.now()-start,beats]);
 }
 {
  const w=world(),a=await w.device();await a.save(n);
  const stale=structuredClone(w.docs.get(key));await a.change(n,{note:'edited'});
  w.docs.set(key,{...stale,status:'done'}); // direct writer bypasses the connector
  check('21 direct writer cannot undo edit',w.docs.get(key).note==='edited',w.docs.get(key));
 }
 {
  const w=world();w.noAssets=true;const a=await w.device();
  const out=await result(a.save(pic)),v=w.docs.get(key);
  check('23 no picture service: no false pending',out!=='ok'||!!a.pictureUrl(v)||/lost/.test(v.pictureStatus),[out,v]);
 }
 {
  const w=world(),a=await w.device();let release;
  w.upload=id=>id==='file1'?new Promise((_,reject)=>release=()=>reject({code:'not_granted'})):undefined;
  const late=result(a.save(pic));await tick();await a.save(pic);release();await late;
  const v=w.docs.get(key);
  check('22/23 late refusal cannot mark a good picture failed',v.pictureId&&!/failed/.test(v.pictureStatus),[v.pictureId,v.pictureStatus,v.revision]);
 }
 {
  const w=world(),a=await w.device();let release;
  w.upload=()=>new Promise(r=>release=r);
  const pending=result(a.save(pic));await tick();w.deny=true;release();
  const out=await pending;w.deny=false;w.upload=null;await a.save(pic);
  await a.retryPictures();
  check('20/22 denied after upload: retry leaves one file',w.files.size===1,[out,[...w.files]]);
 }
 for(const fail of [false,true]){
  const w=world(),a=await w.device();let release;
  w.upload=id=>id==='file1'?new Promise(r=>release=r):undefined;
  const late=result(a.save(pic));await tick();await a.save(pic);
  w.fileFail=fail;release();await late;w.fileFail=false;await a.retryPictures();
  check('22 duplicate cleanup, first removal fails='+fail,w.files.size===1&&w.files.has(w.docs.get(key).pictureId),[...w.files]);
 }
 {
  const w=world(),a=await w.device();await a.save(pic);w.fileFail=true;
  const out=await result(a.remove(w.docs.get(key)));w.fileFail=false;w.time=16000;w.deny=true;
  await a.retryPictures();
  check('24 failed removal reported and retried',out==='partial'&&!w.files.size,[out,w.files.size]);
  check('20 marker update requires protection',w.writes.every(x=>x[2]),w.writes);
 }
 {
  const w=world(),a=await w.device();await a.save(pic);w.noAssets=true;w.time=16000;
  const b=await w.device(),out=await result(b.remove(w.docs.get(key)));
  check('24 missing service does not report picture deleted',out!=='ok'||!w.files.size,[out,w.files.size,w.docs.get(mark)]);
 }
 {
  const w=world(),a=await w.device();await a.save(n);
  for(let i=0;i<24999;i++)w.docs.set('devnotes/del-'+i,{deletedMarker:true,id:String(i)});
  const line=await a.usage(),out=await result(a.remove(n));
  check('cap warning counts markers',/nearly full|limit reached/.test(line),line);
  check('can delete at full capacity',out==='ok'&&!w.docs.has(key),out);
 }
 {
  const m=memory(),a=await connector('browser',m),b=await connector('browser',m);
  // Hold window A's old list write until window B has saved from the same snapshot.
  const set=m.setItem;let held;
  m.setItem=(k,v)=>{if(k==='feedbackkit-notes-test'&&!held)held=()=>set(k,v);else set(k,v)};
  await a.save(n);await b.save({...n,id:'two'});if(held)held();
  const ids=(await a.list()).map(v=>v.id);check('25 two windows retain both notes',ids.length===2,ids);
  m.setItem=(k,v)=>{if(k.startsWith('feedbackkit-del'))throw Error('full');set(k,v)};
  const out=await result(a.remove(n));check('24 marker failure stops deletion',out!=='ok'&&(await a.list()).some(v=>v.id===n.id),out);
 }
 for(const full of [false,true]){
  const m=memory();m.setItem('feedbackkit-notes-test',JSON.stringify([n,{...n,id:'two'}]));
  m.setItem('feedbackkit-deleted-test',JSON.stringify([{id:'three'}]));
  const set=m.setItem;m.setItem=(k,v)=>{if(full&&k.endsWith('-two'))throw Error('full');set(k,v)};
  const a=await connector('browser',m),ids=(await a.list()).map(v=>v.id);
  check('migration, second write blocked='+full,ids.length===2&&await a.isDeleted('three'),[ids,[...m.map.keys()]]);
 }
})().catch(e=>{console.error(e);process.exitCode=2});
