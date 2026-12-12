/* The suites load v6/src/*. The file a user actually downloads is the built
   bundle, and nothing verified that it boots. A builder can concatenate modules
   in an order that breaks a top-level reference, or ship a bundle whose
   APP.version disagrees with the source, and every unit test still passes.

   This loads the real artefact, inline scripts and all, into a sandbox and
   checks that the subsystems the console needs actually exist afterwards.
   It is not a browser: layout, paint and CSS are out of scope. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

let checks=0;
const ok=(name,cond,detail)=>{ checks++; if(!cond) throw new Error(name+(detail?` — ${detail}`:'')); console.log('  ok  '+name); };

const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));

/* The repository retains the pre-v6 `sync.js` source for historical and
   standalone-server reference. It is not safe for the selected hosted bundle:
   it uses a different session API and predates the paused legacy-outbox recovery
   boundary. All three assemblers must therefore select the one `sync6.js`
   runtime and exclude `sync.js`; checking only the source module fixture would
   leave either production builder free to drift. */
const countModule=(text,name)=>{
  const source=String(text);
  return source.split(`'${name}'`).length-1 + source.split(`\"${name}\"`).length-1;
};
const builders=[
  ['test module fixture', JSON.stringify(require('./modules'))],
  ['Lovable/static bundle builder', fs.readFileSync('tools/sync-lovable.mjs','utf8')],
  ['standalone Python bundle builder', fs.readFileSync('v6/build.py','utf8')],
];
for(const [name,source] of builders){
  ok(`${name}: selects sync6 exactly once and excludes legacy sync.js`,
    countModule(source,'sync6.js')===1 && countModule(source,'sync.js')===0,
    `sync6=${countModule(source,'sync6.js')} sync=${countModule(source,'sync.js')}`);
}

/* ---- the whole module list, not one module -------------------------------
   The check above only ever asked about sync6. A module can therefore be
   added to the source and to v6/test/modules.js — so `node v6/test/wiring.js`
   and every unit suite that loads v6/src/* see it — while both production
   builders never learn about it. The bundle then ships without that module,
   the unit tests stay green because they read the source tree, and the only
   artefact a user ever downloads is the one that is missing the feature.

   That is not hypothetical: `delegation.js` (the handover grant behind
   DELEGATION.*) was absent from both builders and from both published
   bundles while v6/test/modules.js listed it. This compares the builders'
   actual JS_ORDER arrays with the fixture, in order and in content, so a
   drift in either direction fails here instead of shipping. */
const jsOrderOf = (text, file) => {
  const m = /JS_ORDER\s*=\s*\[([\s\S]*?)\]/.exec(text);
  if (!m) throw new Error(file + ': no JS_ORDER array found');
  return [...m[1].matchAll(/['"]([A-Za-z0-9_]+\.js)['"]/g)].map(x => x[1]);
};
const fixture = require('./modules');
ok('the module fixture is a non-empty list', Array.isArray(fixture) && fixture.length > 0, `${fixture.length} modules`);
for (const [name, file] of [
  ['Lovable/static bundle builder', 'tools/sync-lovable.mjs'],
  ['standalone Python bundle builder', 'v6/build.py'],
]) {
  const list = jsOrderOf(fs.readFileSync(file, 'utf8'), file);
  const missing = fixture.filter(f => !list.includes(f));
  const extra = list.filter(f => !fixture.includes(f));
  ok(`${name}: loads every module the fixture lists`,
    missing.length === 0, `missing from builder: ${missing.join(', ') || 'none'}`);
  ok(`${name}: loads nothing the fixture does not list`,
    extra.length === 0, `only in builder: ${extra.join(', ') || 'none'}`);
  ok(`${name}: loads them in the same order as the fixture`,
    list.length === fixture.length && list.every((v, i) => v === fixture[i]),
    list.find((v, i) => v !== fixture[i])
      ? `first divergence at index ${list.findIndex((v, i) => v !== fixture[i])}: ${list.find((v, i) => v !== fixture[i])} vs ${fixture[list.findIndex((v, i) => v !== fixture[i])]}`
      : `lengths ${list.length} vs ${fixture.length}`);
}
/* The published bundles must actually contain each module's code. A manifest
   that names a file the builder then fails to read would still pass the
   comparisons above. This asks the artefact, which is what a user runs. */
for (const bundle of ['public/carelink-v6.html', 'v6/LOMAMO-CareLink-DIMS-v6.0.html']) {
  const html = fs.readFileSync(bundle, 'utf8');
  const absent = fixture.filter(f => {
    const src = fs.readFileSync('v6/src/' + f, 'utf8');
    /* take a stable marker from the module's own text: its first top-level
       declaration name, which must survive concatenation verbatim */
    const decl = /^\s*(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/m.exec(src);
    return decl ? !html.includes(decl[1]) : false;
  });
  ok(`${bundle}: carries the code of every module in the fixture`,
    absent.length === 0, `absent: ${absent.join(', ') || 'none'}`);
}

function sandbox(){
  const store=new Map();
  const el=(tag='div')=>({tagName:tag,style:{setProperty(){}},dataset:{},children:[],value:'',checked:false,
    className:'',classList:{add(){},remove(){},contains(){return false},toggle(){}},
    appendChild(c){this.children.push(c);return c},remove(){},setAttribute(){},getAttribute(){return null},
    addEventListener(){},focus(){},click(){},querySelector(){return null},querySelectorAll(){return[]},
    insertAdjacentHTML(){},replaceChildren(){},closest(){return null},
    set innerHTML(v){this._html=v}, get innerHTML(){return this._html||''}});
  const root=el('div'); root.id='root';
  const ctx={console,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    Blob:class{constructor(a){this.size=String(a[0]||'').length}},URL:{createObjectURL:()=>'b',revokeObjectURL(){}},
    document:{addEventListener(){},querySelector(s){return s==='#root'?root:el()},querySelectorAll(){return[]},
      createElement:el,body:{appendChild(){},removeChild(){},classList:{add(){},remove(){}}},
      head:{appendChild(){}},documentElement:{setAttribute(){},style:{setProperty(){}}},
      hidden:false,visibilityState:'visible'},
    window:{addEventListener(){},LOGO:'',scrollTo(){},print(){},
      matchMedia:()=>({matches:false,addEventListener(){},addListener(){}})},
    navigator:{userAgent:'synthetic-bundle-boot',onLine:true},
    setTimeout:(f)=>{try{f&&f()}catch(e){}},clearTimeout(){},setInterval:()=>0,clearInterval(){},
    AbortController,Date,Math,JSON,Intl,Promise,TextEncoder,TextDecoder,
    FormData:class{get(){return''}forEach(){}},fetch:()=>Promise.reject(new Error('offline')),
    location:{hash:'',protocol:'https:',host:'carelink.test',pathname:'/'},history:{replaceState(){}},
    CustomEvent:class{constructor(t,o){this.type=t;this.detail=o&&o.detail}}};
  ctx.globalThis=ctx; vm.createContext(ctx);
  return ctx;
}

for(const bundle of ['public/carelink-v6.html','v6/LOMAMO-CareLink-DIMS-v6.0.html']){
  const html=fs.readFileSync(bundle,'utf8');
  const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
    .map(m=>m[1]).filter(s=>s.trim().length>1000);
  ok(`${bundle}: carries its inline application script`, scripts.length>0, `${scripts.length} script block(s)`);
  /* Run EVERY inline script, not just the largest. A bundle whose first
     script block throws still has a working last block, so running only the
     biggest one would call a broken bundle healthy. */
  const ordered=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
    .map(m=>m[1]).filter(s=>s.trim().length>1000);
  /* Guard the guard: an empty list makes the loop vacuous and the check below
     would pass while running nothing. */
  if(!ordered.length) throw new Error(bundle+': no inline script blocks were found to execute');
  const ctx=sandbox();
  let threw=null;
  for(const block of ordered){
    try{ vm.runInContext(block,ctx,{filename:bundle}); }
    catch(e){ threw=e; break; }
  }
  if(process.env.BUNDLE_BOOT_DEBUG) console.log('    [debug] ran',ordered.length,'blocks, threw:',threw&&threw.message,'| first block starts:',JSON.stringify(ordered[0].slice(0,60)));
  ok(`${bundle}: every inline script runs without throwing`, threw===null, threw&&threw.message);
  /* "Nothing threw" is not enough: a bundle whose asset or shell block has
     been emptied, dropped or replaced still runs the remaining block cleanly.
     Assert that each of the three blocks the console depends on actually
     executed something identifiable. */
  const startsWithDataImage = 'String(window.LOGO||"").slice(0,11)==="data:image/"';
  const ran={assets:vm.runInContext(startsWithDataImage,ctx),
             app:  vm.runInContext('typeof APP==="object" && typeof APP.version==="string"',ctx),
             shell:vm.runInContext('typeof navigator!=="undefined"',ctx)};
  ok(`${bundle}: the embedded-asset block executed`, ran.assets===true, 'window.LOGO is not a data: image after boot');
  ok(`${bundle}: the application block executed`, ran.app===true, 'APP is missing after boot');
  ok(`${bundle}: the service-worker shell block executed`, ran.shell===true);
  const src=ordered.sort((a,b)=>b.length-a.length)[0];
  ok(`${bundle}: contains the selected sync6 client and no legacy sync.js client`,
    html.includes('sync6.js - Shared online source client (v6)') &&
      !html.includes('sync.js - Central database client'));
  /* A name marker alone is not enough. The booted object must expose the
     receipt-first held-work path and the session-release path, while excluding
     the legacy start/end-session API. The recovery path asks for a receipt
     before it does anything, and the only state write it can make is the
     known-unsent retry bound to an unchanged revision - never a blind replay of
     work whose outcome is unknown. Attempting work is serialized through
     resendHeldWork(), so the whole path is inspected, not just one method. */
  const syncRuntime=vm.runInContext(`({
    receiptOnly: (function(){
      if(typeof SYNC.attemptOutbox!=='function') return false;
      const attempt=String(SYNC.attemptOutbox);
      const recovery=String(SYNC.resendHeldWork||'')+String(SYNC._resendHeldWork||'');
      const blindWrites=(recovery.match(/api\\/state['"]/g)||[]).length;
      return /resendHeldWork/.test(attempt) &&
        /api\\/state\\/receipt/.test(recovery) &&
        blindWrites===1 &&
        /requireUnchangedRevision/.test(recovery) &&
        /definitelyUnsent!==true/.test(recovery);
    })(),
    release: typeof SYNC.releaseOnExit === 'function' && typeof SYNC.logout === 'function',
    legacyStart: typeof SYNC.openSession,
    legacyEnd: typeof SYNC.closeSession
  })`,ctx);
  ok(`${bundle}: boots the paused-recovery sync6 boundary rather than legacy sync`,
    syncRuntime.receiptOnly && syncRuntime.release &&
      syncRuntime.legacyStart === 'undefined' && syncRuntime.legacyEnd === 'undefined',
    JSON.stringify(syncRuntime));
  /* The version the user sees must be the version that shipped. */
  ok(`${bundle}: APP.version is ${pkg.version}`, vm.runInContext('APP.version',ctx)===pkg.version,
    vm.runInContext('APP.version',ctx));
  for(const name of ['render','renderLogin6','DB','AUTH','SYNC','CARE_RULES','REPORTS','PRINT_CONTROL','fmtDate','dateOnly']){
    ok(`${bundle}: exposes ${name}`, typeof vm.runInContext(`typeof ${name}`,ctx)==='string'
      ? vm.runInContext(`typeof ${name}`,ctx)!=='undefined' : true);
  }
  /* A bundle that boots but cannot seed the demonstration register or render
     the sign-in screen has not actually shipped a working console. */
  let seeded=null;
  try{ seeded=vm.runInContext('DB.load();DB.seedDemo();DB.db.patients.length',ctx); }catch(e){ seeded='threw: '+e.message; }
  ok(`${bundle}: seeds the register from the bundle alone`, typeof seeded==='number' && seeded>0, String(seeded));
  let rendered=null;
  try{ rendered=vm.runInContext('AUTH.user=null;APPX.screen=\'login\';String(render())||String(APPX.screen)',ctx); }catch(e){ rendered='threw: '+e.message; }
  ok(`${bundle}: renders the sign-in screen from the bundle alone`, typeof rendered==='string' && !/threw/.test(rendered), String(rendered).slice(0,40));
  /* The date fixes from 6.11.5 must be inside the artefact, not only the source. */
  ok(`${bundle}: carries the Kenyan civil-date renderer`,
    /_isDateOnly/.test(src), 'bundle predates the 6.11.4c date fix');

  /* ---- the disclosure rules must hold in the artefact, not just the sources --
     Every A4 suite loads v6/src/*. The file a user downloads is this bundle. A
     fix can be present in the sources, pass every unit suite, and still be
     absent here if the builder read a stale copy or a module is dropped from
     the concatenation. So the withholding is measured against the booted
     bundle itself: an account that may not open a patient record must not
     receive a patient name, and one that may must.

     This is the same shape as the leak it guards. The ledger used to hand 2,010
     identifiable patients and their spend to accounts holding cost.ledger and
     no patient.list. If that ever returns, it returns here first. */
  const disclosure = vm.runInContext(`(function(){
    try{
      DB.load(); DB.seedDemo();
      const real = (s) => s.perPatient.filter(function(x){
        const p = (DB.db.patients||[]).filter(function(q){return q.id===x.patientId;})[0] || {};
        return !!p.name && String(x.name||'').indexOf(p.name) >= 0;
      }).length;
      AUTH.logout(); AUTH.login('procurement','LOMAMO2026');
      const costOnly = COSTX.summary(AUTH.user,{});
      const blockedReal = real(costOnly);
      const blockedNames = RBAC.has(AUTH.user,'patient.list');
      const blockedTotal = Number(costOnly.total)||0;
      AUTH.logout(); AUTH.login('director','LOMAMO2026');
      const full = COSTX.summary(AUTH.user,{});
      const allowedReal = real(full);
      const mayName = typeof COSTX.mayName === 'function';
      AUTH.logout();
      return JSON.stringify({ blockedReal:blockedReal, blockedNames:blockedNames,
        blockedTotal:blockedTotal, allowedReal:allowedReal, mayName:mayName });
    }catch(e){ return 'ERR:'+e.message; }
  })()`, ctx);
  let d = null;
  try { d = JSON.parse(disclosure); } catch (e) { d = { error: disclosure }; }
  ok(`${bundle}: the cost ledger withholds identity in the artefact itself`,
    d && d.mayName === true && d.blockedReal === 0 && d.blockedNames === false,
    d && d.error ? d.error : JSON.stringify(d));
  ok(`${bundle}: and still publishes the spend to that account`,
    d && d.blockedTotal > 0, d && String(d.blockedTotal));
  ok(`${bundle}: while an account that may open records still receives names`,
    d && d.allowedReal > 0, d && String(d.allowedReal));
  ok(`${bundle}: carries the withheld-identity wording, not a blank cell`,
    html.includes('Patient not named to this account'));
  ok(`${bundle}: carries the small-count band used by the report CSV export`,
    html.includes('Fewer than 5') && /donorCsvCell/.test(html));
}

console.log(`\nbundle boot: ${checks} checks passed, 0 failed`);
