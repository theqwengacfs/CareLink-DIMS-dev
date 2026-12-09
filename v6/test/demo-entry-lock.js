/* Six places in the client refuse shared-password demonstration entry by
   asking demoEntryBlocked(). It returned false in earlier builds, which is
   what let "sign in with LOMAMO2026" work on a hosted demo. Nothing pinned
   the closed state, so any one of those six call sites could be re-opened and
   every suite would still pass.

   This pins the lock and proves the sensitive action refuses even when the
   surrounding workspace looks eligible. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');

let checks=0;
const ok=(name,cond,detail)=>{ checks++; if(!cond) throw new Error(name+(detail?` — ${detail}`:'')); console.log('  ok  '+name); };

(async()=>{
  /* This harness deliberately removes WebCrypto: makeCtx now supplies it by
     default (other suites need it), and the derivation check below is only
     meaningful when the platform genuinely cannot do it. */
  const {run}=makeCtx({setTimeout:()=>0,crypto:undefined});
  run('DB.load();DB.seedDemo();');

  /* ---- the gate itself ---- */
  ok('demoEntryBlocked() is permanently closed', run('demoEntryBlocked()')===true);

  /* ---- the sensitive action must refuse, and must say why ---- */
  const toasts=[];
  run(`globalThis.__toasts=[];`);
  run(`if(typeof toast==='function'){ const _t=toast; globalThis.toast=(title,body,tone)=>{ __toasts.push({title:String(title),body:String(body||''),tone:String(tone||'')}); return _t? _t(title,body,tone):undefined; }; }`);
  run(`AUTH.user=null;APPX.screen='login';`);
  await run(`ACTIONS['login-offline-device-mode']()`);
  const said=JSON.parse(run('JSON.stringify(__toasts)'));
  ok('the shared-password device-mode login refuses', said.length>0, 'it said nothing at all');
  ok('and the refusal names the lock rather than failing silently',
    /offline evaluation locked|requires the shared/i.test(said[0].title+' '+said[0].body),
    said[0] && said[0].title);
  ok('no session was opened by the refused action', run('AUTH.user')===null||run('AUTH.user')===undefined);

  /* ---- the other offline entry points are stubs, not back doors ---- */
  ok('offline sign-in cannot mint a credential', (await run(`OFFLINE_SIGNIN.remember({username:'x'},'pw',{db:DB.db})`)).ok===false);
  ok('offline sign-in cannot verify a credential', (await run(`OFFLINE_SIGNIN.attempt('x','pw',{db:DB.db})`)).ok===false);
  ok('offline availability is always unavailable', run(`OFFLINE_SIGNIN.availability('x',DB.db).ok`)===false);

  /* ---- the credential hashing helper must refuse without WebCrypto rather
         than fall back to something weaker ---- */
  ok('the harness really has no WebCrypto (so the next check is meaningful)',
    run('typeof globalThis.crypto')==='undefined');
  let fellBack=false, message='';
  try{ await run(`OFFLINE_SIGNIN.derive('pw','00112233445566778899aabbccddeeff')`); fellBack=true; }
  catch(e){ message=e.message; }
  ok('password derivation refuses instead of falling back to a weak hash', fellBack===false, 'it returned a digest');
  ok('and it explains that the browser cannot do it securely', /cannot create an offline credential securely/i.test(message), message);

  /* ---- the store fails closed on anything unreadable ---- */
  const K=run('OFFLINE_SIGNIN.STORE_KEY');
  ok('a corrupt credential store reads as empty, not as an error', (()=>{
    run(`localStorage.setItem(${JSON.stringify(K)},'{not json')`);
    return run('OFFLINE_SIGNIN.recordFor("a")')===null;
  })());
  ok('a record without a digest is not treated as a credential', (()=>{
    run(`localStorage.setItem(${JSON.stringify(K)},JSON.stringify({a:{username:'a'}}))`);
    return run('OFFLINE_SIGNIN.recordFor("a")')===null;
  })());
  ok('a well-formed record is readable, so the check above is not vacuous', (()=>{
    run(`localStorage.setItem(${JSON.stringify(K)},JSON.stringify({a:{digest:'d',salt:'s'}}))`);
    return run('OFFLINE_SIGNIN.recordFor("a")')!==null;
  })());
  ok('forgetAll clears the store completely', (()=>{
    run('OFFLINE_SIGNIN.forgetAll()');
    return run(`localStorage.getItem(${JSON.stringify(K)})`)==='{}';
  })());
  run(`localStorage.removeItem(${JSON.stringify(K)})`);

  console.log(`\ndemo entry lock: ${checks} checks passed, 0 failed`);
})().catch(e=>{ console.error('FAIL '+(e&&e.message)); process.exit(1); });
