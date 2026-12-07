/* Execute the worker with synthetic responses, caches and a controlled timer.
   This is not browser lifecycle, deployment, privacy or clinical acceptance. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('public/sw.js','utf8');
const cacheName=(source.match(/const CACHE = '([^']+)'/)||[])[1];
assert.ok(cacheName,'worker cache name required');
const origin='https://synthetic.test';

function worker(opts={}) {
 const scope=opts.scope||origin+'/';
 const handlers={},calls={cache:[],fetch:[]},timers=[];
 const self={location:new URL(scope),registration:{scope},addEventListener:(name,fn)=>{handlers[name]=fn;},
  skipWaiting:async()=>{},clients:{claim:async()=>{}}};
 const caches={match:async()=>{throw Error('global cache lookup must not be used');},
  open:async name=>{if(opts.openError)throw Error('synthetic cache open failure');return {put:async()=>{},match:async key=>{calls.cache.push({name,key});if(opts.cacheError)throw Error('synthetic cache unavailable');return opts.shell?opts.shell.clone():undefined;}};},keys:async()=>[],delete:async()=>true};
 const fetch=async input=>{calls.fetch.push(input);return opts.fetch?opts.fetch(input):new Response('SYNTHETIC LIVE',{status:200});};
 const setTimeout=(fn,delay)=>{const timer={fn,delay,cleared:false};timers.push(timer);return timer;};
 const clearTimeout=timer=>{timer.cleared=true;};
 vm.runInNewContext(opts.source||source,{self,caches,fetch,URL,Response,setTimeout,clearTimeout,Promise},{filename:'public/sw.js'});
 function request(url,{method='GET',mode='navigate',headers={}}={}) {
  let response;
  handlers.fetch({request:{url,method,mode,headers:new Headers(headers)},respondWith(p){response=Promise.resolve(p);}});
  return response;
 }
 return {request,calls,timers};
}
async function runChecks(src=source) {
 const app=origin+'/carelink-v6.html',cached=new Response('SYNTHETIC CACHED SHELL');
 for(const url of [app,app+'?v=synthetic',origin+'/',origin+'/index.html']){
  const w=worker({source:src,shell:cached.clone(),fetch:async()=>{throw Error('synthetic offline');}});
  const response=w.request(url);assert.ok(response,'entry navigation must be handled');
  assert.equal(await (await response).text(),'SYNTHETIC CACHED SHELL');
  assert.deepEqual(w.calls.cache.map(x=>x.key),[app]);
  assert.ok(w.calls.cache.every(x=>x.name===cacheName), 'only the active cache is queried');
 }
 {
  const w=worker({source:src,fetch:async()=>{throw Error('synthetic offline');}});
  const r=await w.request(app);assert.equal(r.status,503);assert.match(await r.text(),/not available offline yet/i);
 }
 {
  const w=worker({source:src,cacheError:true,fetch:async()=>{throw Error('synthetic offline');}});
  const r=await w.request(app);assert.equal(r.status,503,'cache access failure and offline should give an honest response');
 }
 {
  const w=worker({source:src,openError:true,fetch:async()=>{throw Error('synthetic offline');}});
  const r=await w.request(app);assert.equal(r.status,503,'cache open failure and offline yields an honest response');
 }
 for(const status of [302,401,403,404]){
  const w=worker({source:src,shell:cached.clone(),fetch:async()=>new Response('SYNTHETIC DENIAL',{status})});
  const r=await w.request(app);assert.equal(r.status,status,'live denial must not be replaced with an old shell');
  assert.equal(await r.text(),'SYNTHETIC DENIAL');assert.deepEqual(w.calls.cache,[]);
 }
 {
  const w=worker({source:src,cacheError:true,fetch:async()=>new Response('SYNTHETIC SERVER ERROR',{status:500})});
  const r=await w.request(app);assert.equal(r.status,500,'cache failure must not hide a live server error');
  assert.equal(await r.text(),'SYNTHETIC SERVER ERROR');
 }
 {
  const w=worker({source:src,cacheError:true});
  const r=await w.request(origin+'/icons/carelink-192.png',{mode:'cors'});
  assert.equal(await r.text(),'SYNTHETIC LIVE','asset cache failure should still try the live network');
 }
 {
  const w=worker({source:src,shell:cached.clone(),fetch:()=>new Promise(()=>{})});
  let settled=false;const p=w.request(app).then(r=>{settled=true;return r;});
  await Promise.resolve();await Promise.resolve();
  assert.equal(settled,false,'stalled navigation must not report a fallback before its timer');
  assert.equal(w.timers.length,1);assert.equal(w.timers[0].delay,6000,'bounded navigation timeout');
  w.timers[0].fn();const r=await p;
  assert.equal(await r.text(),'SYNTHETIC CACHED SHELL');assert.equal(w.timers[0].cleared,true);
 }
 {
  const w=worker({source:src,shell:cached.clone(),fetch:async()=>{throw Error('synthetic offline');}});
  for(const [url,options] of [
   [origin+'/api',{mode:'navigate'}], [origin+'/api/state',{mode:'navigate'}],
   [app,{headers:{authorization:'Bearer synthetic'}}], [app,{headers:{'x-carelink-session':'synthetic'}}],
   [origin+'/download?file=synthetic',{}], [origin+'/documents/example.pdf',{}],
   [origin+'/other-page',{}], [app,{method:'POST'}], ['https://elsewhere.test/carelink-v6.html',{}]
  ]) assert.equal(w.request(url,options),undefined,`${url} must bypass the shell worker`);
  assert.deepEqual(w.calls.fetch,[]);assert.deepEqual(w.calls.cache,[]);
 }
 {
  const w=worker({source:src,scope:origin+'/tenant/',shell:cached.clone(),fetch:async()=>{throw Error('synthetic offline');}});
  for(const url of [origin+'/tenant/',origin+'/tenant/index.html',origin+'/tenant/carelink-v6.html?fixture=1']){
   assert.equal(await (await w.request(url)).text(),'SYNTHETIC CACHED SHELL');
  }
  for(const url of [origin+'/tenant/api',origin+'/tenant/api/state',origin+'/tenant/download'])assert.equal(w.request(url),undefined);
  assert.ok(w.calls.cache.every(x=>x.key===origin+'/tenant/carelink-v6.html' && x.name===cacheName));
 }
 {
  const w=worker({source:src,scope:'https://theqwengacfs.github.io/'});
  const response=await w.request('https://theqwengacfs.github.io/carelink-v6.html');
  assert.equal(response.status,302);assert.equal(response.headers.get('location'),'https://care-link-dims-dev-three.vercel.app/');
  assert.deepEqual(w.calls.cache,[]);assert.deepEqual(w.calls.fetch,[]);
 }
}
async function assertApiGuard(src){
 const marker="new URL('manifest.webmanifest', SCOPE_URL).href,";
 assert.ok(src.includes(marker));
 const instrumented=src.replace(marker,marker+"\n  new URL('api/state', SCOPE_URL).href,");
 const w=worker({source:instrumented});
 assert.equal(w.request(origin+'/api/state',{mode:'cors'}),undefined,'API guard must win even if a shell manifest contains that path');
}
(async()=>{
 await runChecks();await assertApiGuard(source);
 const apiGuard="url.pathname.includes('/api/') || url.pathname.endsWith('/api') || ";
 assert.ok(source.includes(apiGuard));
 await assert.rejects(assertApiGuard(source.replace(apiGuard,'')),undefined,'removed API guard must fail');
 console.log('  ok  negative control: API guard with instrumented shell manifest');
 const mutations=[
  ['authorization guard',"request.headers.has('authorization')","false"],
  ['session guard',"request.headers.has('x-carelink-session')","false"],
  ['navigation scope guard','if (!isAppNavigation(url)) return;',''],
  ['cache isolation','await (await caches.open(CACHE)).match(url)','await caches.match(url)'],
  ['denial passthrough','if (live && live.status >= 300 && live.status < 500) return live;',''],
  ['no-shell status','status: 503, headers','status: 200, headers'],
  ['timer budget','const NAV_TIMEOUT_MS = 6000;','const NAV_TIMEOUT_MS = 600000;'],
 ];
 for(const [name,original,replacement] of mutations){
  assert.ok(source.includes(original),`${name}: mutation must target actual code`);
  await assert.rejects(runChecks(source.replace(original,replacement)),undefined,`${name}: broken guard must fail`);
  console.log('  ok  negative control: '+name);
 }
 console.log('Service worker behaviour: scoped entries, cache errors, controlled timeout, protected requests and retired host passed in a synthetic VM.');
})().catch(e=>{console.error(e);process.exitCode=1;});
