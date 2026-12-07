/* Synthetic worker lifecycle and navigation: failed/invalid updates must not
   replace a usable old shell; cache quota failures must not hide live pages. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('public/sw.js','utf8');
const cacheName=(source.match(/const CACHE = '([^']+)'/)||[])[1];
assert.ok(cacheName && cacheName!=='carelink-shell-v35','updated worker uses a new cache lineage');
const APP='https://synthetic.test/carelink-v6.html';
function fixture(mode){
 const handlers={},store=new Map([['carelink-shell-v35',new Map([[APP,'SYNTHETIC_OLD_SHELL']])],['unrelated-cache',new Map([['key','preserve']])]]);
 let skipped=0,claimed=0;const deleted=[],matched=[];
 const caches={
  async open(name){if(!store.has(name))store.set(name,new Map());return {async put(url,response){
   if((mode==='put-fail'||mode==='navigation-put-fail')&&url===APP)throw Error('synthetic quota');store.get(name).set(url,response);
  },async match(url){matched.push(url);return store.get(name).get(url);}};},
  async keys(){return [...store.keys()];},async delete(name){deleted.push(name);return store.delete(name);},
  async match(url){matched.push(url);for(const c of store.values())if(c.has(url))return c.get(url);return undefined;}
 };
 const self={location:new URL('https://synthetic.test/sw.js'),registration:{scope:'https://synthetic.test/'},
  addEventListener:(event,fn)=>{handlers[event]=fn;},skipWaiting:async()=>{skipped++;},clients:{claim:async()=>{claimed++;}}};
 const fetch=async input=>{
  const url=typeof input==='string'?input:input.url;
  if(url===APP && mode==='network-fail')throw Error('synthetic offline');
  if(mode==='optional-fail'&&url.endsWith('/icons/carelink-192.png'))throw Error('synthetic optional asset outage');
  const app=url===APP;
  const status=app&&mode==='http-fail'?503:app&&mode==='partial'?206:200;
  const type=app&&mode==='opaque'?'opaque':'basic';
  const responseUrl=app&&mode==='wrong-url'?'https://synthetic.test/other':url;
  const contentType=app&&mode==='wrong-type'?'application/json':app&&mode==='missing-type'?'':'text/html; charset=utf-8';
  const result={ok:status>=200&&status<300,status,type,url:responseUrl,redirected:app&&mode==='redirect',
   headers:new Headers(contentType?{'content-type':contentType}:{}),body:'SYNTHETIC_LIVE_PAGE',clone(){return this;}};
  return result;
 };
 vm.runInNewContext(source,{self,caches,fetch,URL,Response,setTimeout,clearTimeout,Promise},{filename:'public/sw.js'});
 const install=()=>{let work;handlers.install({waitUntil(p){work=p;}});return work;};
 const activate=()=>{let work;handlers.activate({waitUntil(p){work=p;}});return work;};
 const navigate=()=>{let response;
  // Model an already active worker whose own cache contains a previous shell.
  if(!store.has(cacheName))store.set(cacheName,new Map([[APP,'SYNTHETIC_OLD_SHELL']]));
  handlers.fetch({request:{url:APP,method:'GET',mode:'navigate',headers:new Headers()},respondWith(p){response=p;}});return response;};
 return {store,deleted,matched,install,activate,navigate,get skipped(){return skipped;},get claimed(){return claimed;}};
}
(async()=>{
 const invalid=['network-fail','http-fail','opaque','put-fail','redirect','wrong-url','wrong-type','missing-type','partial'];
 for(const mode of invalid){
  const f=fixture(mode);await assert.rejects(f.install(),/Application shell was not stored/);
  assert.equal(f.skipped,0,`${mode}: failed update cannot skip waiting`);
  assert.equal(f.store.get('carelink-shell-v35').get(APP),'SYNTHETIC_OLD_SHELL');
  assert.deepEqual(f.deleted,[],`${mode}: no existing cache removed during failure`);
 }
 for(const mode of ['success','optional-fail']){
  const f=fixture(mode);await f.install();assert.equal(f.skipped,1);
  assert.ok(f.store.get(cacheName).has(APP));
  await f.activate();assert.equal(f.claimed,1);assert.ok(f.deleted.includes('carelink-shell-v35'));
  assert.ok(f.store.has(cacheName));assert.ok(f.store.has('unrelated-cache'));
 }
 for(const mode of ['redirect','wrong-url','wrong-type','missing-type','partial']){
  const f=fixture(mode),live=await f.navigate();
  assert.equal(live.body,'SYNTHETIC_LIVE_PAGE',`${mode}: successful live navigation still returned`);
  assert.equal(f.store.get('carelink-shell-v35').get(APP),'SYNTHETIC_OLD_SHELL');
  assert.equal(f.store.get(cacheName).get(APP),'SYNTHETIC_OLD_SHELL',`${mode}: invalid response never replaces the active shell`);
 }
 {
  const f=fixture('navigation-put-fail'),live=await f.navigate();
  assert.equal(live.body,'SYNTHETIC_LIVE_PAGE','cache quota failure cannot hide a successful live response');
  assert.equal(f.store.get('carelink-shell-v35').get(APP),'SYNTHETIC_OLD_SHELL');
  assert.deepEqual(f.matched,[],'quota failure does not silently substitute stale shell');
 }
 {
  const f=fixture('success'),live=await f.navigate();
  assert.equal(live.body,'SYNTHETIC_LIVE_PAGE');assert.equal(f.store.get(cacheName).get(APP),live,'valid shell cached');
 }
 for(const mode of ['http-fail','network-fail']){
  const f=fixture(mode);assert.equal(await f.navigate(),'SYNTHETIC_OLD_SHELL',`${mode}: existing shell supports offline fallback`);
 }
 console.log('PWA update/navigation safety: invalid shells and storage failures preserve old cache; successful live pages survive cache quota errors.');
})().catch(e=>{console.error(e);process.exitCode=1;});
