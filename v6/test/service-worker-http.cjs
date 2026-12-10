/* Synthetic loopback HTTP responses exercise actual fetch response metadata.
   No browser or real records are used; the local server closes before exit. */
/* Executes the shipped worker against real loopback HTTP, so a cached shell is
   only ever replaced by a response that actually looked like the app (200, not
   redirected, the same URL, text/html). A synthetic Response cannot show any of
   that. No browser and no real records are involved. */
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const vm=require('node:vm');
const {once}=require('node:events');
const source=fs.readFileSync('public/sw.js','utf8');
const cacheName=(source.match(/const CACHE = '([^']+)'/)||[])[1];
let mode='valid';
const server=http.createServer((req,res)=>{
 if(req.url==='/carelink-v6.html'){
  if(mode==='redirect'){res.writeHead(302,{location:'/synthetic-login'});res.end();return;}
  if(mode==='partial'){res.writeHead(206,{'content-type':'text/html','content-range':'bytes 0-4/10'});res.end('PARTI');return;}
  if(mode==='non-html'){res.writeHead(200,{'content-type':'application/json'});res.end('{"synthetic":true}');return;}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<html>SYNTHETIC SHELL</html>');return;
 }
 if(req.url==='/synthetic-login'){res.writeHead(200,{'content-type':'text/html'});res.end('<html>SYNTHETIC LOGIN</html>');return;}
 res.writeHead(200,{'content-type':'text/plain'});res.end('SYNTHETIC OPTIONAL ASSET');
});
function worker(scope,{quota=false}={}){
 const app=scope+'carelink-v6.html',handlers={},old='carelink-shell-v35';
 const store=new Map([[old,new Map([[app,new Response('SYNTHETIC OLD SHELL')]])]]);let skipped=0;
 const caches={async open(name){if(!store.has(name))store.set(name,new Map());return {
  async put(url,response){if(quota&&url===app)throw Error('synthetic quota');store.get(name).set(url,response.clone());},
  async match(url){return store.get(name).get(url)?.clone();}};},
  async keys(){return [...store.keys()];},async delete(name){return store.delete(name);}};
 const self={location:new URL(scope),registration:{scope},addEventListener:(name,fn)=>{handlers[name]=fn;},
  skipWaiting:async()=>{skipped++;},clients:{claim:async()=>{}}};
 const fetchRequest=(input,opts)=>fetch(typeof input==='string'?input:input.url,opts);
 vm.runInNewContext(source,{self,caches,fetch:fetchRequest,URL,Response,setTimeout,clearTimeout,Promise},{filename:'public/sw.js'});
 return {store,old,app,get skipped(){return skipped;},install(){let p;handlers.install({waitUntil(x){p=x;}});return p;},
  navigate(){let p;handlers.fetch({request:{url:app,method:'GET',mode:'navigate',headers:new Headers()},respondWith(x){p=x;}});return p;}};
}
(async()=>{
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const scope=`http://127.0.0.1:${server.address().port}/`;
 try{
  mode='valid';const good=worker(scope);await good.install();assert.equal(good.skipped,1);
  assert.equal(await good.store.get(cacheName).get(good.app).text(),'<html>SYNTHETIC SHELL</html>');
  for(mode of ['redirect','partial','non-html']){
   const w=worker(scope);await assert.rejects(w.install(),/Application shell was not stored/);
   assert.equal(w.skipped,0);assert.equal(await w.store.get(w.old).get(w.app).text(),'SYNTHETIC OLD SHELL');
   assert.ok(!w.store.get(cacheName).has(w.app));
  }
  mode='valid';const quota=worker(scope,{quota:true});const live=await quota.navigate();
  assert.equal(live.status,200);assert.equal(await live.text(),'<html>SYNTHETIC SHELL</html>');
  assert.equal(await quota.store.get(quota.old).get(quota.app).text(),'SYNTHETIC OLD SHELL');
  console.log('Service worker loopback HTTP: real fetch metadata rejects redirect, partial and non-HTML shell; quota error retains live response.');
 }finally{server.closeAllConnections();server.close();await once(server,'close');}
})().catch(e=>{console.error(e);server.closeAllConnections();server.close();process.exitCode=1;});
