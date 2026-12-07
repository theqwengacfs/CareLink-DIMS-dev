/* The offline shell is the one file that has to work when the network is gone,
   and the suite only ever read its source text. "sw.js contains caches.match"
   does not establish that a caregiver with no signal sees the app instead of a
   blank screen.

   This executes the real worker in a sandbox and drives its fetch handler
   through the branches that matter, including the two that matter most: the
   honest failure when nothing is cached, and the absolute refusal to intercept
   API payloads or authenticated requests. */
const fs=require('node:fs');
const vm=require('node:vm');

let checks=0;
const ok=(name,cond,detail)=>{ checks++; if(!cond) throw new Error(name+(detail?` — ${detail}`:'')); console.log('  ok  '+name); };

const HOST='care-link-dims-dev-three.vercel.app';
const ORIGIN='https://'+HOST;
const APP_URL=ORIGIN+'/carelink-v6.html';

function loadWorker(opts={}){
  const src=fs.readFileSync('public/sw.js','utf8');
  const listeners={};
  const self={addEventListener:(e,f)=>{listeners[e]=f},skipWaiting(){},
    clients:{claim(){},matchAll:async()=>[]},
    location:{hostname:opts.hostname||HOST,origin:ORIGIN},
    registration:{scope:ORIGIN+'/'}};
  const shell=('cachedShell' in opts)?opts.cachedShell:new Response('CACHED SHELL',{status:200});
  const ctx={self,
    caches:{open:async()=>({put:async()=>{},addAll:async()=>{},add:async()=>{}}),
      keys:async()=>[],match:async()=>shell,delete:async()=>true},
    fetch:opts.fetch||(async()=>new Response('LIVE',{status:200})),
    Response,Request,URL,Promise,console,setTimeout,clearTimeout,
    location:self.location};
  ctx.globalThis=ctx; vm.createContext(ctx);
  vm.runInContext(src,ctx,{filename:'sw.js'});
  return {listeners,ctx,run:c=>vm.runInContext(c,ctx)};
}
const nav=(url=APP_URL)=>{ const e={request:{url,method:'GET',mode:'navigate',headers:{has:()=>false}}}; e.respondWith=p=>{e.p=p}; return e; };
const req=(url,headers=()=>false)=>({ request:{url,method:'GET',mode:'cors',headers:{has:headers}} });

(async()=>{
  /* ---- the worker must load at all ---- */
  {
    const w=loadWorker();
    ok('the worker registers a fetch handler', typeof w.listeners.fetch==='function');
    ok('it does not treat the canonical host as retired', w.run('RETIRED_PAGES')===false);
  }

  /* ---- offline, shell cached: the app must open ---- */
  {
    const w=loadWorker({fetch:async()=>{throw new Error('offline')}});
    const e=nav(); w.listeners.fetch(e);
    const r=await e.p;
    ok('offline with a cached shell serves the app', r.status===200 && (await r.text())==='CACHED SHELL');
  }

  /* ---- offline, nothing cached: an honest message, never a blank screen ---- */
  {
    const w=loadWorker({fetch:async()=>{throw new Error('offline')},cachedShell:null});
    const e=nav(); w.listeners.fetch(e);
    const r=await e.p; const body=await r.text();
    ok('offline with no shell returns 503, not a blank page', r.status===503, String(r.status));
    ok('and it tells the caregiver what to do about it',
      /not available offline yet/i.test(body) && /once while online/i.test(body), body.slice(0,60));
  }

  /* ---- a stalled link must not hang the app ---- */
  /* The worker races the network against NAV_TIMEOUT_MS (6s) and serves the
     cached shell when the timer wins. Measured, not assumed: the first version
     of this check allowed 50ms and failed against correct code. The bound here
     is generous enough to distinguish "fell back" from "hung" without waiting
     on a real six-second timer in every test run. */
  {
    const w=loadWorker({fetch:()=>new Promise(()=>{})});
    const e=nav(); w.listeners.fetch(e);
    const started=Date.now();
    const r=await Promise.race([e.p, new Promise(res=>setTimeout(()=>res('HUNG'),9000))]);
    const waited=Date.now()-started;
    ok('a stalled navigation falls back instead of hanging', r!=='HUNG' && r.status===200,
      r==='HUNG' ? 'still pending after 9s' : 'resolved in '+waited+'ms');
    ok('the fallback is bounded by the documented six-second budget', waited>=5500,
      'resolved in '+waited+'ms, before the timeout could have fired');
  }

  /* ---- protected data must never pass through the cache ---- */
  {
    const w=loadWorker();
    let intercepted=false;
    /* This one is not uniquely load-bearing today - an /api/ path is also
       declined by the shell-URL check - but it guards a real future change:
       the day someone adds an API path to SHELL_URLS, patient payloads would
       be cached and this is the check that would say so. */
    w.listeners.fetch({ ...req(ORIGIN+'/api/state'), respondWith(){intercepted=true} });
    ok('API payloads are never intercepted', intercepted===false);

    /* The header guard is only load-bearing where the URL would otherwise be
       handled - a shell URL requested with credentials. Testing it against an
       arbitrary path proves nothing: that path is declined by the shell-URL
       check whether the guard exists or not. Verified by removing the guard
       and watching an /anything request stay unintercepted. */
    intercepted=false;
    w.listeners.fetch({ ...req(APP_URL,h=>h==='authorization'), respondWith(){intercepted=true} });
    ok('a shell URL requested with an authorisation header is never cached', intercepted===false);

    intercepted=false;
    w.listeners.fetch({ ...req(APP_URL,h=>h==='x-carelink-session'), respondWith(){intercepted=true} });
    ok('a shell URL requested with a session header is never cached', intercepted===false);

    intercepted=false;
    w.listeners.fetch({ request:{url:ORIGIN+'/x',method:'POST',mode:'cors',headers:{has:()=>false}}, respondWith(){intercepted=true} });
    ok('non-GET requests are never intercepted', intercepted===false);

    intercepted=false;
    w.listeners.fetch({ ...req('https://elsewhere.example/x'), respondWith(){intercepted=true} });
    ok('cross-origin requests are never intercepted', intercepted===false);
  }

  /* ---- the retired host must never serve a stale commissioning shell ---- */
  {
    const w=loadWorker({hostname:'theqwengacfs.github.io'});
    ok('the retired host is detected', w.run('RETIRED_PAGES')===true);
    const e=nav('https://theqwengacfs.github.io/carelink-v6.html');
    w.listeners.fetch(e);
    const r=await e.p;
    ok('the retired host redirects to the canonical origin rather than serving a cached shell',
      r.status===302, String(r.status));
  }

  console.log(`\nservice worker behaviour: ${checks} checks passed, 0 failed`);
})().catch(e=>{ console.error('FAIL '+(e&&e.message)); process.exit(1); });
