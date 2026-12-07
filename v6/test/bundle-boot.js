/* Execute the actual generated inline scripts in document order in a synthetic
   VM. This detects some broken builds, not browser, offline, security, clinical
   or deployment acceptance. Negative controls below guard against vacuous tests. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

function sandbox() {
  const store = new Map(), listeners = new Map(), registered = [];
  const el = (tag = 'div') => ({tagName:tag, style:{setProperty(){}}, dataset:{}, children:[], value:'', checked:false,
    className:'', classList:{add(){},remove(){},contains(){return false},toggle(){}},
    appendChild(c){this.children.push(c);return c;}, remove(){}, setAttribute(){}, getAttribute(){return null;},
    addEventListener(){}, focus(){}, click(){}, querySelector(){return null;}, querySelectorAll(){return [];},
    insertAdjacentHTML(){}, replaceChildren(){}, closest(){return null;},
    set innerHTML(v){this._html=v;}, get innerHTML(){return this._html||'';}});
  const root = el('div'); root.id = 'root';
  const reg = {waiting:null, addEventListener(){}};
  const sw = {register(url){registered.push(url);return Promise.resolve(reg);}, addEventListener(){},
    getRegistration(){return Promise.resolve(reg);}, ready:Promise.resolve(reg)};
  const ctx = {console, localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    Blob:class{constructor(a){this.size=String(a[0]||'').length;}}, URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL(){}},
    document:{readyState:'complete', addEventListener(){}, querySelector(s){return s==='#root'?root:el();}, querySelectorAll(){return [];},
      getElementById(){return null;}, createElement:el, body:{appendChild(){},removeChild(){},classList:{add(){},remove(){}}},
      head:{appendChild(){}},documentElement:{setAttribute(){},style:{setProperty(){}}},hidden:false,visibilityState:'visible'},
    window:{addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);},
      LOGO:'',scrollTo(){},print(){},matchMedia:()=>({matches:false,addEventListener(){},addListener(){}})},
    navigator:{userAgent:'synthetic-bundle-boot',onLine:true,serviceWorker:sw},
    // Queue timers; synchronously running them here is not a browser event loop.
    setTimeout(){return 1;},clearTimeout(){},setInterval(){return 1;},clearInterval(){},
    AbortController,Date,Math,JSON,Intl,Promise,TextEncoder,TextDecoder,
    FormData:class{get(){return '';}forEach(){}},fetch:()=>Promise.reject(new Error('synthetic offline')),
    location:{hash:'',protocol:'https:',hostname:'carelink.test',host:'carelink.test',pathname:'/'},history:{replaceState(){}},
    CustomEvent:class{constructor(t,o){this.type=t;this.detail=o&&o.detail;}}};
  ctx.globalThis=ctx;vm.createContext(ctx);
  return {ctx,root,listeners,registered};
}
function blocks(html) {
  const found = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.ok(found.length, 'no inline scripts found');
  for(const match of found) assert.ok(!/\bsrc\s*=/i.test(match[1]), 'external script is not exercised by this test');
  return found.map(match=>match[2]);
}
function verify(html, label) {
  const scripts = blocks(html);
  const {ctx,root,listeners,registered}=sandbox();
  for(let i=0;i<scripts.length;i++) {
    try { vm.runInContext(scripts[i],ctx,{filename:`${label} script ${i+1}`,timeout:10000}); }
    catch(e) { throw new Error(`inline script ${i+1} failed: ${e.message}`); }
  }
  assert.ok(String(ctx.window.LOGO).startsWith('data:image/'), 'embedded asset block did not execute');
  assert.equal(vm.runInContext('typeof APP === "object" && APP.version',ctx), pkg.version, 'application or version missing');
  for(const name of ['render','renderLogin6','DB','AUTH','SYNC','CARE_RULES','REPORTS','PRINT_CONTROL','fmtDate','dateOnly']) {
    assert.notEqual(vm.runInContext(`typeof ${name}`,ctx),'undefined',`${name} missing`);
  }
  assert.ok(listeners.has('beforeinstallprompt'), 'PWA install listener missing');
  assert.deepEqual(registered,['./sw.js'],'PWA shell registration missing');
  assert.ok(scripts.some(s=>s.includes('_isDateOnly')),'civil-date renderer missing');
  const n=vm.runInContext('DB.load(); DB.seedDemo(); DB.db.patients.length',ctx,{timeout:10000});
  assert.ok(n>0,'synthetic demo register was not seeded');
  vm.runInContext("AUTH.user=null; APPX.screen='login'; LOGIN6.tab='signin'; render()",ctx,{timeout:10000});
  assert.match(root.innerHTML,/name="username"/, 'username field was not rendered');
  assert.match(root.innerHTML,/name="password"/, 'password field was not rendered');
  return scripts;
}
function replaceScript(html, index, replacement) {
  let n=0;
  return html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,(all,open,body,close)=>
    n++===index ? open+replacement+close : all);
}
const paths=['public/carelink-v6.html','v6/LOMAMO-CareLink-DIMS-v6.0.html'];
const moduleFiles=require('./modules');
const expectedApp='\n'+moduleFiles.map(file=>fs.readFileSync(`v6/src/${file}`,'utf8')).join('\n')+'\n';
function assertCurrentBundle(scripts,label){
  assert.ok(scripts.includes(expectedApp),`${label}: app block differs from ordered source modules; rebuild before release`);
}
for(const path of paths){
  const scripts=verify(fs.readFileSync(path,'utf8'),path);
  assertCurrentBundle(scripts,path);
  console.log(`  ok  ${path}: ordered source matches bundle; inline blocks, PWA registration and sign-in execute in a synthetic VM`);
}
const html=fs.readFileSync(paths[0],'utf8');
const scripts=blocks(html);
const indexOf=(text)=>{const found=scripts.map((s,i)=>s.includes(text)?i:-1).filter(i=>i>=0);assert.equal(found.length,1,`expected one ${text} block`);return found[0];};
const head=indexOf('Retired Pages copies');
const assets=indexOf('/* ===== Embedded assets ===== */');
const app=indexOf("const APP = {");
const shell=indexOf('/* CareLink PWA shell.');
const stale=replaceScript(html,app,scripts[app]+'\n/* synthetic stale bundle */');
assert.throws(()=>assertCurrentBundle(blocks(stale),'synthetic stale bundle'),/differs from ordered source modules/);
console.log('  ok  negative control: source and bundle differ');
const cases=[
 ['short head script throws',replaceScript(html,head,"throw new Error('synthetic short head failure')"),/inline script .*synthetic short head failure/],
 ['asset block empty',replaceScript(html,assets,''),/embedded asset block did not execute/],
 ['application block empty',replaceScript(html,app,''),/application or version missing/],
 ['PWA block empty',replaceScript(html,shell,''),/PWA install listener missing/],
 ['short extra script throws',html.slice(0,html.lastIndexOf('</body>'))+"<script>throw new Error('synthetic extra failure')</script>"+html.slice(html.lastIndexOf('</body>')),/inline script .*synthetic extra failure/],
 ['PWA registration removed',replaceScript(html,shell,scripts[shell].replace("navigator.serviceWorker.register('./sw.js')","Promise.resolve()")),/PWA shell registration missing/],
 ['wrong app version',replaceScript(html,app,scripts[app].replace(`version: '${pkg.version}'`,"version: '0.0.0'")),/application or version missing/],
 ['no-op render',replaceScript(html,app,scripts[app].replace('function render(){','function render(){ return;')),/username field was not rendered/],
 ['date marker absent',replaceScript(html,app,scripts[app].replaceAll('_isDateOnly','_syntheticOtherDate')),/civil-date renderer missing/],
];
for(const [name,modified,error] of cases){assert.throws(()=>verify(modified,`negative control ${name}`),error,name);console.log(`  ok  negative control: ${name}`);}
console.log('Bundle boot: synthetic VM checks and negative controls passed; not real-browser or deployment verification.');
