// Run from either built repository root with CHROMIUM_PATH set. Node + Playwright.
const { chromium } = require('playwright');
const url = require('url').pathToFileURL(process.cwd() + '/dev/felt_castle_siege_dev.html').href;
const modern = require('fs').readFileSync('dev/feedback-kit/core.js','utf8').includes('migrateQueue');
const test = (name, pass, data) => {
  console.log(pass?'PASS':'FAIL', name, JSON.stringify(data));
  if (!pass) process.exitCode=1;
};
async function setup(modern) {
  window.records=new Map(); window.files=new Set(); window.attempts=0;
  const snap=v=>({exists:v!==undefined,data:()=>structuredClone(v)});
  const db={doc:k=>({
    acquire:async()=>({acquired:true}), // scheduling only, see separate lease tests
    get:async()=>snap(records.get(k)),
    set:async v=>{
      attempts++;
      if(window.refuse)throw {code:'invalid_argument'};
      records.set(k,structuredClone(v));
    },
    update:async v=>Object.assign(records.get(k),v),
    delete:async()=>{if(!window.ignoreDelete) records.delete(k)}
  }),collection:()=>({get:async()=>({docs:[...records.values()].map(snap)})})};
  window.uploads=0;
  const assets={upload:async()=>{
    const id='pic'+(++uploads);
    if(window.hold && uploads===1)await new Promise(r=>window.release=r);
    if(window.failUpload)throw {code:'unavailable'};
    files.add(id);return {id};
  },delete:async id=>{if(window.keepFiles)throw {code:'unavailable'};return {deleted:files.delete(id)}},
  list:async()=>({usage:{bytes:0,maxBytes:100,files:files.size,maxFiles:100}})};
  window.claude={use:async k=>({db,assets,user:{isOwner:async()=>true}}[k]||null)};
  const appId='felt-castle-siege';
  window.enqueue=note=>{
    const e={appId,queued:'x',note};
    localStorage.setItem(modern?'feedbackkit-q-'+appId+'-'+note.id:'feedbackkit-queue-'+appId,JSON.stringify(modern?e:[e]));
  };
}
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 async function page(){
   const p=await b.newPage();p.setDefaultTimeout(25000);
   await p.addInitScript(setup,modern);await p.goto(url);await p.waitForSelector('#fk-btn');return p;
 }
 async function save(p){
   await p.click('#fk-btn');await p.fill('#fk-note','Sample');
   await p.click('#fk-box > button:has-text("Save note")');
 }
 async function list(p){
   await p.click('#fk-btn');await p.click('text=Saved notes');await p.waitForSelector('#fk-saved');
 }
 try {
  const p=await page();
  await p.evaluate(()=>window.hold=true);await save(p);
  await p.waitForFunction(()=>window.release && FeedbackKit.queued().length===1);
  await p.evaluate(()=>FeedbackKit.retryNow());
  await p.evaluate(()=>release());await p.waitForTimeout(500);
  const late=await p.evaluate(()=>[records.size,files.size,uploads,FeedbackKit.queued().length]);
  test('22 actual 15s timeout: one record, one file, queue clear',late.join()==='1,1,2,0'||late.join()==='1,1,1,0',late);
  await p.close();
  const q=await page();
  await q.evaluate(()=>{window.failUpload=true;const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){if(k.startsWith('feedbackkit-pics-'))throw Error('full');set.call(this,k,v)}});
  await save(q);await q.waitForFunction(()=>window.uploads>0);await q.waitForTimeout(120);
  const loss=await q.evaluate(()=>{const n=[...records.values()][0];return [n.pictureStatus,n.revision,document.querySelector('#fk-box')?.innerText.slice(-145)]});
  test('23 loss recorded and revision raised',/lost/.test(loss[0])&&loss[1]>1,loss);
  test('23 immediate warning',/lost|picture failed|couldn.t save.*picture/i.test(loss[2]),loss[2]);
  await q.waitForSelector('#fk-panel',{state:'detached'});
  await q.evaluate(()=>{const n=[...records.values()][0];enqueue({...n,note:'Old',revision:1});Object.assign(n,{revision:4,status:'done',note:'Sample'})});
  await q.evaluate(()=>FeedbackKit.retryNow());
  const fresh=await q.evaluate(()=>{const n=[...records.values()][0];return [n.revision,n.status,n.note,FeedbackKit.queued().length]});
  test('18 retry preserves newer words and status',fresh.join()==='4,done,Sample,0',fresh);
  await q.close();
  const r=await page();await save(r);await r.waitForSelector('#fk-panel',{state:'detached'});
  await r.evaluate(()=>{enqueue([...records.values()][0]);window.ignoreDelete=true});
  await list(r);await r.click('#fk-saved .fk-open');await r.click('#fk-note-view button:text-is("Delete")');
  await r.locator('button:text-is("Delete")').last().click();await r.waitForTimeout(450);
  const partial=await r.evaluate(()=>[FeedbackKit.queued().length,records.size,document.querySelector('#fk-saved')?.innerText.slice(-230)]);
  test('24 retain queue when note removal unconfirmed',partial[0]===1,partial);
  await r.close();
  const s=await page();await save(s);await s.waitForSelector('#fk-panel',{state:'detached'});
  await s.evaluate(()=>{enqueue([...records.values()][0]);records.clear();window.refuse=true;attempts=0});
  await list(s);await s.evaluate(()=>FeedbackKit.retryNow());await s.evaluate(()=>FeedbackKit.retryNow());
  const refuse=await s.evaluate(()=>[attempts,document.querySelector('#fk-saved').innerText.slice(0,250)]);
  test('25 permanent refusal tried once',refuse[0]===1,refuse);
  test('25 open list shows refusal',/couldn.t save/i.test(refuse[1]),refuse);
  await s.evaluate(()=>{const v=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('feedbackkit-q'))));const n=(Array.isArray(v)?v[0]:v).note;
    records.set('devnotes/del-'+n.id,{id:n.id,deletedMarker:true});
    document.querySelector('#fk-saved').remove()});
  await s.click('text=Saved notes');await s.waitForSelector('#fk-saved');
  test('19 marker also hides failed local copy',await s.locator('#fk-saved .fk-open').count()===0,await s.locator('#fk-saved .fk-open').count());
  await s.close();
  const t=await page();
  await t.evaluate(()=>{window.refuse=true;enqueue({id:'test',revision:1});const set=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){if(k.startsWith('feedbackkit-q')&&v.includes('"failed"'))throw Error('full');set.call(this,k,v)}});
  await t.evaluate(()=>FeedbackKit.retryNow());await t.evaluate(()=>FeedbackKit.retryNow());
  test('25 refusal when device has no space for reason',await t.evaluate(()=>attempts===1),await t.evaluate(()=>attempts));
  await t.close();
  const u=await page();await save(u);await u.waitForSelector('#fk-panel',{state:'detached'});
  await u.evaluate(()=>{const n=[...records.values()][0];n.status='done';n.history=[{field:'status',new:'done',date:'2020-01-01'}];window.keepFiles=true});
  await list(u);await u.click('#fk-saved button:has-text("finished notes older")');await u.locator('button:text-is("Clear")').last().click();await u.waitForTimeout(400);
  const bulk=await u.evaluate(()=>[files.size,document.querySelector('#fk-saved').innerText.slice(-180)]);
  test('24 bulk clear reports remaining file',!bulk[0]||/couldn.t|partial|remaining|failed/i.test(bulk[1]),bulk);
  await u.close();
  const m=await page();
  await m.evaluate(()=>localStorage.setItem('feedbackkit-queue-felt-castle-siege',JSON.stringify(['one','two'].map(id=>({appId:'felt-castle-siege',note:{id,revision:1}})))));
  await m.reload();await m.waitForSelector('#fk-btn');await m.waitForTimeout(300);
  const migrated=await m.evaluate(()=>[records.size,FeedbackKit.queued().length]);
  test('25 old waiting list migrates and drains',migrated.join()==='2,0',migrated);await m.close();
  const ctx=await b.newContext(),tabs=await Promise.all([ctx.newPage(),ctx.newPage()]);
  for(const tab of tabs){await tab.goto(url);await tab.waitForSelector('#fk-btn')}
  // Force both windows to have the same initial list snapshot for their first save.
  await tabs[1].evaluate(()=>{const get=Storage.prototype.getItem;
   Storage.prototype.getItem=function(k){if(k==='feedbackkit-notes-felt-castle-siege')return null;return get.call(this,k)}});
  for(const tab of tabs){await save(tab);await tab.waitForSelector('#fk-panel',{state:'detached'})}
  const count=await tabs[0].evaluate(async()=>(await FeedbackKit.notes()).length);
  test('25 two tabs from same starting list',count===2,count);
  await ctx.close();
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=2});
