/* Optional actual-Chromium form/draft transition checks; synthetic fixture only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {clinicalFixture} from './clinical-api-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const fixture=await clinicalFixture(), username='caregiver.nairobird', firstUser='mcm.kisumu';
const logout=await fixture.call('auth/logout',{method:'POST',token:fixture.tokens[username]});
assert.equal(logout.status,200);
assert.equal((await fixture.call('auth/logout',{method:'POST',token:fixture.tokens[firstUser]})).status,200);
fixture.change(s=>{
  s.creds[firstUser].mustChange=true;
  const user=s.db.users.find(u=>u.username===firstUser);user.mustChange=true;user.mustChangePassword=true;
});
const server=http.createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const parts=[];for await(const p of req)parts.push(p);
      req.body=parts.length?JSON.parse(Buffer.concat(parts).toString('utf8')):{};
      return await fixture.handler(req,res);
    }
    let target=new URL(req.url,'http://fixture').pathname.replace(/^\//,'');
    if(!target||target==='carelink-v6.html')target='public/carelink-v6.html';
    if(!fs.existsSync(path.join(root,target)))target='public/'+target;
    const file=path.resolve(root,target);
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.png')?'image/png':'application/json');
    res.end(fs.readFileSync(file));
  }catch(e){console.error(e);res.writeHead(500);res.end();}
});
let browser;
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const binary=process.env.CHROMIUM_PATH?null:(await import('@sparticuz/chromium')).default;
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||await binary.executablePath(),args:['--no-sandbox']});
  console.log('Form transition browser: checking first-password opening.');
  // A genuine first-login password form is not an unfinished clinical form.
  // It must still open a fresh scoped workspace after its password commits.
  const firstContext=await browser.newContext({viewport:{width:1280,height:800}});
  await firstContext.route('**/*',route=>{const u=route.request().url();return u.startsWith(base+'/')||u.startsWith('blob:')||u.startsWith('data:')?route.continue():route.abort();});
  const firstPage=await firstContext.newPage(),firstErrors=[];
  firstPage.on('pageerror',e=>firstErrors.push(e.message));
  await firstPage.goto(base+'/carelink-v6.html');
  await firstPage.locator('[data-act="goto-login"]').first().click();
  let firstLogin=firstPage.locator('form[data-form="login6"]');
  await firstLogin.locator('[name="username"]').fill(firstUser);await firstLogin.locator('[name="password"]').fill(fixture.passwords[firstUser]);
  await firstLogin.locator('[type="submit"]').click();
  const change=firstPage.locator('form[data-form="mustchange6"]');await change.waitFor({timeout:30000});
  assert.equal(await firstPage.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),'1');
  await change.locator('[name="current"]').fill(fixture.passwords[firstUser]);
  await change.locator('[name="password"]').fill('Orchid#Velvet2032!Xyz');
  await change.locator('[name="password2"]').fill('Orchid#Velvet2032!Xyz');
  assert.equal(await firstPage.evaluate(()=>unsubmittedFormPending()),false,'the password gate must not block its own scoped pull');
  await change.locator('[type="submit"]').click();
  try{await firstPage.waitForFunction(()=>AUTH.user?.username==='mcm.kisumu'&&!AUTH.mustChange&&APPX.screen==='app'&&!SYNC._passwordBeforeWorkspace&&!SYNC._openingLoginToken&&!LOGIN6.mustChangeBusy,null,{timeout:15000});}
  catch(e){console.error('First-login fixture state',await firstPage.evaluate(()=>({user:AUTH.user?.username,mustChange:AUTH.mustChange,screen:APPX.screen,error:LOGIN6.error,state:SYNC.state,message:SYNC.message,opening:Boolean(SYNC._openingLoginToken)})),firstErrors);throw e;}
  assert.equal(await firstPage.evaluate(()=>sessionStorage.getItem('carelink.session.unopened')),null);
  assert.ok(await firstPage.evaluate(()=>SYNC.sessionToken));
  console.log('Form transition browser: checking delayed sign-out.');
  // Delay only the response after the real fixture has released the lease.
  // Work typed in that interval must not be lost or attributed to another user.
  await firstPage.evaluate(async()=>{
    SYNC.stopPolling();clearTimeout(SYNC._timer);await SYNC.push();SYNC.queue=()=>{};
    const original=SYNC._json.bind(SYNC);
    SYNC._json=async(url,opts)=>{
      const result=await original(url,opts);
      if(url==='api/auth/logout'&&result.ok&&result.body?.ok===true){
        window.__releaseCommitted=true;
        await new Promise(resolve=>{window.__finishRelease=resolve;});
      }
      return result;
    };
    window.__leaving=ACTIONS.logout();
  });
  await firstPage.waitForFunction(()=>window.__releaseCommitted===true,{timeout:30000});
  await firstPage.evaluate(()=>{
    openModal({title:'Synthetic release race',body:'<form data-form="release-race"><textarea name="notes"></textarea></form>',footer:'<button data-act="close-modal">Cancel</button>'});
    DB.db.visits.push({id:'synthetic-release-race',patientId:'long',notes:'Synthetic raced edit'});APPX.dirty=true;
  });
  await firstPage.locator('form[data-form="release-race"] [name="notes"]').fill('Synthetic form during release');
  await firstPage.evaluate(async()=>{window.__finishRelease();await window.__leaving;});
  assert.equal(await firstPage.evaluate(()=>SYNC.sessionToken),null);
  assert.equal(await firstPage.evaluate(()=>AUTH.user?.username),firstUser);
  assert.equal(await firstPage.evaluate(()=>SYNC.heldOutbox()),1);
  await firstPage.evaluate(()=>ACTIONS.logout());
  assert.equal(await firstPage.locator('form[data-form="release-race"] [name="notes"]').inputValue(),'Synthetic form during release');
  await firstPage.evaluate(()=>ACTIONS['draft-save-close']({draftid:'release-race'}));
  await firstPage.waitForFunction(()=>modalStack.length===0);
  await firstPage.evaluate(()=>ACTIONS.logout());
  await firstPage.waitForFunction(()=>!AUTH.user&&APPX.screen==='login');
  assert.equal(await firstPage.evaluate(()=>SYNC.heldOutbox()),1,'the raced edit stays held after returning to sign-in');
  /* A different writer advances the synthetic source, so this unsent copy
     cannot be applied against its original revision without review. */
  fixture.change(s=>{s.rev+=1;});
  firstLogin=firstPage.locator('form[data-form="login6"]');
  await firstLogin.locator('[name="username"]').fill(username);await firstLogin.locator('[name="password"]').fill(fixture.passwords[username]);
  await firstLogin.locator('[type="submit"]').click();
  await firstPage.waitForFunction(()=>Boolean(LOGIN6.error));
  assert.equal(await firstPage.evaluate(()=>AUTH.user),null,'a different account cannot inherit the raced page');
  firstLogin=firstPage.locator('form[data-form="login6"]');
  await firstLogin.locator('[name="username"]').fill(firstUser);await firstLogin.locator('[name="password"]').fill('Orchid#Velvet2032!Xyz');
  await firstLogin.locator('[type="submit"]').click();
  await firstPage.locator('[data-act="login-resume-held"]').waitFor();
  await firstPage.locator('[data-act="login-resume-held"]').click();
  await firstPage.waitForFunction(()=>AUTH.user?.username==='mcm.kisumu'&&APPX.screen==='app',{timeout:30000});
  assert.equal(await firstPage.evaluate(()=>SYNC.heldOutbox()),1);
  assert.equal(await firstPage.evaluate(()=>SYNC.loadOutbox().patches.some(p=>p.id==='synthetic-release-race')),true);
  assert.equal(await firstPage.evaluate(()=>DB.db.visits.some(v=>v.id==='synthetic-release-race')),false,'recovery opens only the fresh scoped snapshot');
  assert.deepEqual(firstErrors,[]);
  await firstContext.close();
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.route('**/*',route=>{const u=route.request().url();return u.startsWith(base+'/')||u.startsWith('blob:')||u.startsWith('data:')?route.continue():route.abort();});
  const page=await context.newPage(),errors=[],controls=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url()===base+'/api/session/save-control')controls.push(r.url());});
  await page.goto(base+'/carelink-v6.html');
  await page.waitForSelector('[data-act="goto-login"]');await page.locator('[data-act="goto-login"]').first().click();
  const login=page.locator('form[data-form="login6"]');
  await login.locator('[name="username"]').fill(username);await login.locator('[name="password"]').fill(fixture.passwords[username]);
  await login.locator('[type="submit"]').click();
  await page.waitForFunction(()=>AUTH.user?.username==='caregiver.nairobird'&&APPX.screen==='app',{timeout:30000});
  await page.evaluate(async()=>{SYNC.stopPolling();clearTimeout(SYNC._timer);await SYNC.push();SYNC.queue=()=>{};});
  console.log('Form transition browser: checking scoped navigation and drafts.');
  // A page-level form can be dirty without focus or a DB patch. A poll that
  // started before the edit, explicit snapshot adoption and a deferred redraw
  // must all leave its entries and the existing revision untouched.
  const beforeFormRev=await page.evaluate(()=>SYNC.rev);
  await page.evaluate(()=>{
    window.__formOldJson=SYNC._json;
    SYNC._json=()=>new Promise(resolve=>{window.__finishFormPoll=resolve;});
    window.__formPoll=SYNC.tick();
  });
  await page.waitForFunction(()=>typeof window.__finishFormPoll==='function');
  await page.evaluate(()=>document.querySelector('#root').insertAdjacentHTML('beforeend',
    '<form data-form="synthetic-inline"><textarea name="notes"></textarea></form>'));
  await page.locator('form[data-form="synthetic-inline"] [name="notes"]').fill('Synthetic inline work');
  await page.locator('form[data-form="synthetic-inline"] [name="notes"]').blur();
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true);
  assert.equal(await page.evaluate(()=>SYNC.adoptRemote(DB.blank(),SYNC.rev+1,'synthetic')),false);
  await page.evaluate(()=>SYNC.softRefresh());
  assert.equal(await page.evaluate(()=>SYNC.flushPending()),false);
  await page.evaluate(async()=>{
    window.__finishFormPoll({ok:true,body:{rev:SYNC.rev+1,patches:[{c:'visits',id:'remote-synthetic',set:{notes:'Synthetic remote'}}]}});
    await window.__formPoll;
  });
  assert.equal(await page.evaluate(()=>SYNC.rev),beforeFormRev);
  assert.equal(await page.locator('form[data-form="synthetic-inline"] [name="notes"]').inputValue(),'Synthetic inline work');
  assert.equal(await page.evaluate(()=>DB.db.visits.some(v=>v.id==='remote-synthetic')),false);
  const inlineView=await page.evaluate(()=>APPX.view);
  assert.equal(await page.evaluate(()=>go('patients')),false,'direct navigation cannot replace an edited page form');
  assert.equal(await page.evaluate(()=>goRender('patients')),false,'a delayed view callback rechecks the form');
  await page.evaluate(()=>{location.hash='#/patients?synthetic=1';});
  await page.waitForTimeout(60);
  assert.equal(await page.evaluate(()=>APPX.view),inlineView,'browser hash navigation cannot replace an edited page form');
  assert.equal(await page.locator('form[data-form="synthetic-inline"] [name="notes"]').inputValue(),'Synthetic inline work');
  await page.evaluate(()=>{document.querySelector('form[data-form="synthetic-inline"]').remove();SYNC._json=window.__formOldJson;SYNC.pendingRemote=false;SYNC.state='connected';});

  // Browser history stores the destination index, not the page being left.
  // Back and Forward must restore the intended route, and a dirty inline form
  // must keep both its content and the repaired history state.
  await page.evaluate(()=>{document.startViewTransition=undefined;go('patients');go('home');});
  const homeIndex=await page.evaluate(()=>NAVH.idx);
  assert.equal(await page.evaluate(()=>history.state.n),homeIndex);
  await page.goBack();await page.waitForFunction(()=>APPX.view==='patients');
  assert.equal(await page.evaluate(()=>NAVH.idx),homeIndex-1);
  await page.goForward();await page.waitForFunction(()=>APPX.view==='home');
  assert.equal(await page.evaluate(()=>NAVH.idx),homeIndex);
  await page.evaluate(()=>{
    document.querySelector('#root').insertAdjacentHTML('beforeend','<form data-form="history-inline"><textarea name="notes"></textarea></form>');
    window.__minimizations=0;window.Capacitor={Plugins:{App:{minimizeApp(){window.__minimizations++;}}}};
  });
  await page.locator('form[data-form="history-inline"] [name="notes"]').fill('Synthetic history work');
  await page.evaluate(()=>handleNativeBack());
  assert.equal(await page.evaluate(()=>window.__minimizations),0,'a dirty page cannot be minimized by the simulated native Back callback');
  assert.equal(await page.evaluate(()=>APPX.view),'home');
  await page.goBack();await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>APPX.view),'home');
  assert.equal(await page.evaluate(()=>NAVH.idx),homeIndex);
  assert.equal(await page.evaluate(()=>history.state.n),homeIndex,'blocked browser Back repairs the entry index');
  assert.equal(await page.evaluate(()=>location.hash),'#/home');
  assert.equal(await page.locator('form[data-form="history-inline"] [name="notes"]').inputValue(),'Synthetic history work');
  await page.evaluate(()=>{document.querySelector('form[data-form="history-inline"]').remove();handleNativeBack();});
  assert.equal(await page.evaluate(()=>APPX.view),'patients','the simulated native callback uses NAVH.back()');
  assert.equal(await page.evaluate(()=>NAVH.idx),homeIndex-1);
  assert.equal(await page.evaluate(()=>window.__minimizations),0);
  await page.evaluate(()=>{
    openModal({title:'Synthetic protected sheet',allowDraft:false,body:'<form data-form="native-sheet"><textarea name="notes"></textarea></form>'});
    document.querySelector('form[data-form="native-sheet"] [name="notes"]').value='Synthetic sheet work';
    openModal({title:'Synthetic upper sheet',stack:true,body:'<p>Upper sheet</p>'});
    window.__nativeConfirm=window.confirm;window.confirm=()=>false;
    handleNativeBack();
  });
  assert.equal(await page.evaluate(()=>modalStack.length),1,'native Back closes only the top sheet');
  await page.evaluate(()=>handleNativeBack());
  assert.equal(await page.evaluate(()=>modalStack.length),1,'declining discard preserves the dirty lower sheet');
  assert.equal(await page.locator('form[data-form="native-sheet"] [name="notes"]').inputValue(),'Synthetic sheet work');
  await page.evaluate(()=>{closeModal(true);window.confirm=window.__nativeConfirm;delete window.Capacitor;});
  // Exercise the actual consent form: both checked and unchecked purposes
  // matter, and restoring a different choice could change consent semantics.
  await page.evaluate(()=>ACTIONS['edit-consent']({id:'long'}));
  const consent=page.locator('form[data-form="consent"]');
  await consent.locator('[name="purpose_internal"]').uncheck();
  await consent.locator('[name="purpose_storytelling"]').check();
  await consent.locator('[name="note"]').fill('Synthetic reason to review');
  await page.locator('.modal-f [data-act="close-modal"]').click();
  await page.waitForFunction(()=>modalStack.length===0);
  await page.evaluate(()=>ACTIONS['edit-consent']({id:'long'}));
  assert.equal(await consent.locator('[name="purpose_internal"]').isChecked(),false,'withdrawn purpose remains unchecked in the draft');
  assert.equal(await consent.locator('[name="purpose_storytelling"]').isChecked(),true,'selected purpose remains checked in the draft');
  assert.equal(await consent.locator('[name="note"]').inputValue(),'Synthetic reason to review');
  await page.evaluate(()=>{clearDraft('consent',document.querySelector('#conForm'));closeModal(true);});
  // The real paper-form editor uses repeated names for multiple selections.
  await page.evaluate(()=>openFormEditor('home_visit','long'));
  const paper=page.locator('form[data-form="form-save"]');
  await paper.locator('[name="atHome"]').selectOption('Yes');
  await paper.locator('[name="arvsAsPrescribed"]').selectOption('Yes');
  const arv=paper.locator('[name="arvList"]');
  assert.ok(await arv.count()>=2);
  await arv.nth(0).check({force:true});await arv.nth(1).check({force:true});
  const chosen=await page.evaluate(()=>Array.from(document.querySelectorAll('#formDoc [name="arvList"]')).filter(el=>el.checked).map(el=>el.value));
  await page.locator('.modal-f [data-act="close-modal"]').click();
  await page.waitForFunction(()=>modalStack.length===0);
  await page.evaluate(()=>openFormEditor('home_visit','long'));
  assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('#formDoc [name="arvList"]')).filter(el=>el.checked).map(el=>el.value)),chosen,
    'every checked option on a real form must survive draft restoration');
  assert.equal(await paper.locator('[name="arvList"]').first().isVisible(),true,'restored selections reveal their dependent controls');
  await page.evaluate(()=>{clearDraft('form-save',document.querySelector('#formDoc'));closeModal(true);});
  // Exercise other control shapes as well as structural mismatch handling.
  const shapesBody=missing=>`<form id="synthetic-shapes">
    <input name="choices" type="checkbox" value="a" checked><input name="choices" type="checkbox" value="b">
    <input name="answer" type="radio" value="yes" checked><input name="answer" type="radio" value="no">
    <select name="multiple" multiple><option value="a" selected>A</option><option value="b">B</option>${missing?'':'<option value="c">C</option>'}</select>
    <input name="repeated" value="first"><input name="repeated" value="second"><textarea name="note"></textarea></form>`;
  const shapes=async missing=>page.evaluate(body=>openModal({title:'Synthetic shapes',body,footer:'<button data-act="close-modal">Cancel</button>'}),shapesBody(missing));
  await shapes(false);
  let shapeForm=page.locator('#synthetic-shapes');
  await shapeForm.locator('[name="choices"]').nth(0).uncheck();await shapeForm.locator('[name="choices"]').nth(1).check();
  await shapeForm.locator('[name="answer"]').nth(1).check();
  await shapeForm.locator('[name="multiple"]').selectOption(['b','c']);
  await shapeForm.locator('[name="repeated"]').nth(0).fill('synthetic first');await shapeForm.locator('[name="repeated"]').nth(1).fill('synthetic second');
  await shapeForm.locator('[name="note"]').fill('Synthetic shape draft');
  await page.locator('.modal-f [data-act="close-modal"]').click();await page.waitForFunction(()=>modalStack.length===0);
  await shapes(false);shapeForm=page.locator('#synthetic-shapes');
  assert.deepEqual(await shapeForm.locator('[name="choices"]').evaluateAll(es=>es.map(e=>e.checked)),[false,true]);
  assert.deepEqual(await shapeForm.locator('[name="answer"]').evaluateAll(es=>es.map(e=>e.checked)),[false,true]);
  assert.deepEqual(await shapeForm.locator('[name="multiple"] option:checked').evaluateAll(es=>es.map(e=>e.value)),['b','c']);
  assert.deepEqual(await shapeForm.locator('[name="repeated"]').evaluateAll(es=>es.map(e=>e.value)),['synthetic first','synthetic second']);
  const savedShape=await page.evaluate(()=>readDeviceDraft('synthetic-shapes',document.querySelector('#synthetic-shapes')).raw);
  await page.evaluate(()=>closeModal(true));
  await shapes(true);shapeForm=page.locator('#synthetic-shapes');
  assert.match(await page.locator('[data-draft-title]').innerText(),/could not be restored/i);
  await shapeForm.locator('[name="note"]').fill('Different form structure');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-shapes'}));
  assert.equal(await shapeForm.locator('[name="note"]').inputValue(),'Different form structure');
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-shapes',document.querySelector('#synthetic-shapes')).raw),savedShape,
    'an incompatible form cannot overwrite the previous copy');
  await page.locator('[data-act="discard-draft"]').click();await page.waitForFunction(()=>modalStack.length===0);
  // Bind every hidden field and form data attribute, including names that were
  // not in the old identity allowlist. A draft for one record must never be
  // silently restored into another record or operation.
  const openContext=async (asset,opaque,tag)=>page.evaluate(({asset,opaque,tag})=>openModal({title:'Synthetic context',
    body:`<form data-form="synthetic-context" data-opaque="${tag}"><input type="hidden" name="assetId" value="${asset}"><input type="hidden" name="unknown_selector" value="${opaque}"><textarea name="notes"></textarea></form>`,
    footer:'<button data-act="close-modal">Cancel</button>'}),{asset,opaque,tag});
  await openContext('asset-a','selector-a','scope-a');
  await page.locator('form[data-form="synthetic-context"] [name="notes"]').fill('Synthetic asset A entry');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-context'}));
  for(const parts of [['asset-b','selector-a','scope-a'],['asset-a','selector-b','scope-a'],['asset-a','selector-a','scope-b']]){
    await openContext(...parts);
    assert.equal(await page.locator('form[data-form="synthetic-context"] [name="notes"]').inputValue(),'',
      'different hidden or data context must not inherit another draft');
    await page.evaluate(()=>closeModal(true));
  }
  await openContext('asset-a','selector-a','scope-a');
  assert.equal(await page.locator('form[data-form="synthetic-context"] [name="notes"]').inputValue(),'Synthetic asset A entry');
  await page.evaluate(()=>{clearDraft('synthetic-context',document.querySelector('form[data-form="synthetic-context"]'));closeModal(true);});

  // Confirmations are decisions, not values to resurrect in a draft.
  await page.evaluate(()=>openModal({title:'Synthetic attestation',body:'<form data-form="synthetic-attestation"><textarea name="notes"></textarea><input type="checkbox" name="identityConfirmed"></form>',footer:'<button data-act="close-modal">Cancel</button>'}));
  await page.locator('form[data-form="synthetic-attestation"] [name="notes"]').fill('Synthetic note');
  await page.locator('[name="identityConfirmed"]').check();
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-attestation'}));
  assert.equal(await page.locator('[name="identityConfirmed"]').isChecked(),true,'a changed attestation cannot silently vanish or be restored later');
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-attestation',document.querySelector('form[data-form="synthetic-attestation"]')).value),null);
  await page.locator('[name="identityConfirmed"]').uncheck();
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-attestation'}));
  await page.waitForFunction(()=>modalStack.length===0);
  await page.evaluate(()=>openModal({title:'Synthetic attestation',body:'<form data-form="synthetic-attestation"><textarea name="notes"></textarea><input type="checkbox" name="identityConfirmed"></form>',footer:'<button data-act="close-modal">Cancel</button>'}));
  assert.equal(await page.locator('[name="identityConfirmed"]').isChecked(),false);
  assert.equal(await page.locator('form[data-form="synthetic-attestation"] [name="notes"]').inputValue(),'Synthetic note');
  await page.evaluate(()=>{clearDraft('synthetic-attestation',document.querySelector('form[data-form="synthetic-attestation"]'));closeModal(true);});

  // Work entered before a script disables a field, or typed into an unnamed
  // associated field, must not disappear under a successful draft message.
  await page.evaluate(()=>openModal({title:'Synthetic controls',body:'<form id="synthetic-controls" data-form="synthetic-controls"><fieldset><textarea name="disabledNote"></textarea></fieldset><textarea name="notes"></textarea><textarea id="unnamed-control"></textarea></form>',footer:'<button data-act="close-modal">Cancel</button>'}));
  await page.locator('[name="disabledNote"]').fill('Synthetic disabled entry');
  await page.evaluate(()=>{document.querySelector('#synthetic-controls fieldset').disabled=true;});
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true);
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-controls'}));
  assert.equal(await page.locator('[name="disabledNote"]').inputValue(),'Synthetic disabled entry');
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-controls',document.querySelector('#synthetic-controls')).value),null);
  await page.evaluate(()=>{document.querySelector('#synthetic-controls fieldset').disabled=false;document.querySelector('[name="disabledNote"]').value='';});
  await page.locator('#unnamed-control').fill('Synthetic unnamed entry');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-controls'}));
  assert.equal(await page.locator('#unnamed-control').inputValue(),'Synthetic unnamed entry');
  await page.evaluate(()=>{document.querySelector('#unnamed-control').value='';
    const external=document.createElement('textarea');external.id='external-form-control';external.setAttribute('form','synthetic-controls');document.body.appendChild(external);});
  await page.locator('#external-form-control').fill('Synthetic external entry');
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true,'associated controls outside the modal count as unsubmitted work');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-controls'}));
  assert.equal(await page.locator('#external-form-control').inputValue(),'Synthetic external entry');
  await page.evaluate(()=>{document.querySelector('#external-form-control').remove();closeModal(true);});
  // Files and drawn marks cannot be represented as a restored device form.
  await page.evaluate(()=>openModal({title:'Synthetic file',body:'<form data-form="synthetic-file"><input type="file" name="attachment"><textarea name="note"></textarea></form>',footer:'<button data-act="close-modal">Cancel</button>'}));
  await page.locator('[name="attachment"]').setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')});
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-file'}));
  assert.equal(await page.locator('[name="attachment"]').evaluate(e=>e.files.length),1);
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-file',document.querySelector('form[data-form="synthetic-file"]')).value),null);
  await page.locator('[name="attachment"]').setInputFiles([]);await page.evaluate(()=>closeModal(true));
  await page.evaluate(()=>openModal({title:'Synthetic mark',body:`<form data-form="synthetic-mark">${INK_PAD.field('synthetic-mark-pad',{name:'signature'})}</form>`,footer:'<button data-act="close-modal">Cancel</button>'}));
  await page.evaluate(()=>{const canvas=document.querySelector('#synthetic-mark-pad');ACTIONS['ink-draw'](canvas.dataset,canvas);});
  const canvas=page.locator('#synthetic-mark-pad'),rect=await canvas.boundingBox();
  await page.mouse.move(rect.x+20,rect.y+20);await page.mouse.down();await page.mouse.move(rect.x+80,rect.y+40,{steps:4});await page.mouse.up();
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true,'an unsent drawn mark counts as form work');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-mark'}));
  assert.ok(await page.evaluate(()=>document.querySelector('[data-ink-record="synthetic-mark-pad"]').value),'a drawn mark remains open instead of being falsely saved');
  await page.evaluate(()=>{INK_PAD.reset('synthetic-mark-pad');closeModal(true);});
  // Two tabs that opened the same device form before either saved must not
  // knowingly overwrite each other. This is a check/read/write guard, not CAS.
  const otherTab=await context.newPage();
  await otherTab.goto(base+'/carelink-v6.html');await otherTab.waitForSelector('[data-act="goto-login"]');
  const author=await page.evaluate(()=>({id:AUTH.user.id,username:AUTH.user.username,roleId:AUTH.user.roleId}));
  await otherTab.evaluate(u=>{DB.db=DB.blank();AUTH.user=u;AUTH.online=false;SYNC.queue=()=>{};},author);
  const tabBody='<form data-form="synthetic-tabs"><input type="hidden" name="patientId" value="synthetic-tab-case"><textarea name="notes"></textarea></form>';
  for(const tab of [page,otherTab]) await tab.evaluate(body=>openModal({title:'Synthetic tabs',body,footer:'<button data-act="close-modal">Cancel</button>'}),tabBody);
  await page.locator('form[data-form="synthetic-tabs"] [name="notes"]').fill('Tab A entries');
  await otherTab.locator('form[data-form="synthetic-tabs"] [name="notes"]').fill('Tab B entries');
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-tabs'}));
  await otherTab.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-tabs'}));
  assert.equal(await otherTab.locator('form[data-form="synthetic-tabs"] [name="notes"]').inputValue(),'Tab B entries');
  assert.match(await otherTab.locator('.toasts').innerText(),/draft not retained/i);
  assert.match(await otherTab.evaluate(()=>readDeviceDraft('synthetic-tabs',document.querySelector('form[data-form="synthetic-tabs"]')).raw),/Tab A entries/);
  await otherTab.evaluate(()=>closeModal(true));await otherTab.close();
  await page.evaluate(body=>openModal({title:'Synthetic tabs',body,footer:'<button data-act="close-modal">Cancel</button>'}),tabBody);
  assert.equal(await page.locator('form[data-form="synthetic-tabs"] [name="notes"]').inputValue(),'Tab A entries');
  await page.evaluate(()=>{clearDraft('synthetic-tabs',document.querySelector('form[data-form="synthetic-tabs"]'));closeModal(true);});
  const open=async id=>{
    await page.evaluate(id=>openModal({title:'Synthetic draft',body:`<form data-form="synthetic-draft" data-id="${id}">
      <input type="hidden" name="patientId" value="${id}"><label>Notes <textarea name="notes"></textarea></label>
      <label>Password <input type="password" name="password"></label></form>`,footer:'<button type="button" data-act="close-modal">Cancel</button>'}),id);
    await page.waitForTimeout(30);
  };
  await open('synthetic-a');
  await page.locator('[name="notes"]').fill('Synthetic notes for A');
  await page.locator('[name="password"]').fill('Synthetic-secret-not-a-real-password');
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true);
  await page.evaluate(()=>ACTIONS['draft-save-close']({draftid:'synthetic-draft'}));
  assert.equal(await page.locator('[name="password"]').inputValue(),'Synthetic-secret-not-a-real-password',
    'a changed secret cannot silently vanish on save-and-close');
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-draft',document.querySelector('form[data-form="synthetic-draft"]')).value),null);
  page.once('dialog',dialog=>dialog.dismiss());
  await page.locator('.modal-f [data-act="close-modal"]').click();
  assert.equal(await page.locator('[name="password"]').inputValue(),'Synthetic-secret-not-a-real-password',
    'declining explicit discard leaves the secret and form open');
  await page.locator('[name="password"]').fill('');
  // Closing an incidental stacked sheet must never close a dirty form below it.
  await page.evaluate(()=>openModal({title:'Synthetic confirmation',stack:true,body:'<p>Another sheet</p>',footer:'<button data-act="close-modal">Cancel</button>'}));
  assert.equal(await page.evaluate(()=>modalStack.length),2);
  await page.evaluate(()=>closeModal());
  await page.waitForSelector('[aria-label="Synthetic confirmation"]',{state:'detached'});
  assert.equal(await page.evaluate(()=>modalStack.length),1);
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A');
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true);
  // Incidental dialogs, print and calling must not replace or close a form
  // that is being edited beneath them.
  await page.evaluate(()=>openModal({title:'Synthetic incidental sheet',body:'<p>Another sheet</p>'}));
  assert.equal(await page.evaluate(()=>modalStack.length),2,'opening a non-stacked sheet must protect the dirty form');
  await page.evaluate(()=>closeModal(true));
  await page.waitForSelector('[aria-label="Synthetic incidental sheet"]',{state:'detached'});
  await page.evaluate(()=>PRINT_CONTROL.open('workspace'));
  assert.equal(await page.evaluate(()=>modalStack.length),2);
  await page.evaluate(()=>closeModal(true));
  await page.waitForSelector('[aria-label="Print centre"]',{state:'detached'});
  await page.evaluate(()=>CALLING._openWindow('dm:synthetic-a:synthetic-b','audio','incoming'));
  await page.waitForFunction(()=>CALLING._window!==null);
  await page.evaluate(()=>CALLING.cleanup());
  await page.waitForSelector('[aria-label="Audio call"]',{state:'detached'});
  assert.equal(await page.evaluate(()=>modalStack.length),1,'ending a call dismisses only the call sheet');
  await page.evaluate(()=>ACTIONS.go({v:'home'}));
  assert.equal(await page.evaluate(()=>modalStack.length),1,'navigation must not close an unfinished form');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A');
  assert.notEqual(await page.evaluate(()=>SYNC.label()),'Online · all saved');
  const before=controls.length;
  await page.evaluate(()=>ACTIONS.logout());
  assert.equal(controls.length,before,'an unsubmitted form must block the save-control report');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A');
  assert.ok(await page.evaluate(()=>SYNC.sessionToken));
  await page.evaluate(()=>ACTIONS['open-switch-account']());
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A','switching must not discard the form');
  const viewBeforeGuard=await page.evaluate(()=>APPX.view);
  await page.evaluate(async()=>{
    await ACCOUNT_SWITCHER.executeLiveSwitch({get:k=>k==='username'?'synthetic.other':'synthetic-password'});
    await ACCOUNT_SWITCHER.executeDemoSwitch({u:'synthetic.other'});
    ACTIONS['delegation-issue']();ACTIONS['wtheme-more']();
  });
  assert.equal(await page.evaluate(()=>AUTH.user?.username),'caregiver.nairobird');
  assert.equal(await page.evaluate(()=>APPX.view),viewBeforeGuard,'secondary transition paths must not navigate over a dirty form');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A');
  assert.equal(await page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),true);
  await page.locator('.modal-f [data-act="close-modal"]').click();
  await page.waitForFunction(()=>modalStack.length===0);
  const draftsA=await page.evaluate(()=>JSON.stringify(DB.db.drafts));
  assert.match(draftsA,/Synthetic notes for A/);
  assert.doesNotMatch(draftsA,/Synthetic-secret-not-a-real-password/,'passwords must never enter the draft');
  // A device readback is not useful if the next scoped pull silently replaces
  // the draft before its owner can reopen it. In a large hosted workspace the
  // legacy whole-workspace cache is intentionally removed; the independent
  // form copy must survive that too.
  await page.evaluate(()=>{
    DB.db.patients=Array.from({length:501},(_,i)=>({id:'synthetic-large-'+i}));
    DB.persistState();SYNC.rebase();APPX.dirty=false;
  });
  assert.equal(await page.evaluate(()=>localStorage.getItem(DB.KEY)),null,'large hosted workspaces do not retain the whole snapshot');
  await page.reload();
  await page.waitForFunction(()=>AUTH.user?.username==='caregiver.nairobird'&&APPX.screen==='app',{timeout:30000});
  await page.evaluate(async()=>{SYNC.stopPolling();clearTimeout(SYNC._timer);await SYNC.push();SYNC.queue=()=>{};});
  const listedA=await page.evaluate(()=>WORKSPACE_DRAFTS.itemsFor(AUTH.user).filter(x=>x.source==='form'));
  assert.ok(listedA.some(x=>x.rawKey.includes('synthetic-a')),'the draft dashboard discovers an independent device draft after reload');
  assert.ok(listedA.every(x=>!x.summary.includes('Synthetic notes for A')),'the dashboard does not reveal cached form values that may have left current scope');
  await open('synthetic-a');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A','the same owner can reopen a retained draft after reload');
  assert.equal(await page.evaluate(()=>{
    const original=AUTH.user;AUTH.user={id:'synthetic-other',username:'synthetic.other'};
    try{return loadDraft('synthetic-draft',document.querySelector('form[data-form="synthetic-draft"]'))===null;}
    finally{AUTH.user=original;}
  }),true,'a different account cannot restore the first account’s draft');
  await page.evaluate(()=>closeModal(true));
  await open('synthetic-b');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'','another patient/record must not inherit A’s draft');
  await page.locator('[name="notes"]').fill('Synthetic notes for B');
  await page.locator('.modal-f [data-act="close-modal"]').click();
  await page.waitForFunction(()=>modalStack.length===0);
  await open('synthetic-a');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for A');
  assert.equal(await page.locator('[name="password"]').inputValue(),'');
  await page.evaluate(()=>{const f=document.querySelector('form[data-form="synthetic-draft"]');clearDraft('synthetic-draft',f);closeModal(true);});
  await open('synthetic-b');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for B','clearing A must preserve B’s separate draft');
  console.log('Form transition browser: checking draft account binding.');
  // Reused IDs or usernames do not inherit each other's independent copies.
  // A legacy ID-only copy is visible only as an ownership warning and cannot
  // be restored, replaced or removed as if the present account owned it.
  const identityDrafts=await page.evaluate(()=>{
    const original=AUTH.user,form=document.querySelector('form[data-form="synthetic-draft"]');
    const rawKey=draftKey('synthetic-draft',form),deviceKey=deviceDraftKey('synthetic-draft',form);
    const raw=localStorage.getItem(deviceKey),workspace=JSON.stringify(DB.db.drafts?.[rawKey]||null);
    const variants=[{...original,username:'synthetic.recreated-name'},{...original,id:'synthetic-recreated-id'}];
    const other=variants.map(user=>{
      AUTH.user=user;
      return {restored:!!loadDraft('synthetic-draft',form),listed:deviceDraftsFor(user).entries.some(e=>e.key===rawKey),
        discarded:discardDraftByKey(rawKey,raw,workspace),preserved:localStorage.getItem(deviceKey)===raw};
    });
    AUTH.user={...original,username:original.username.toUpperCase()};
    const sameCanonical=loadDraft('synthetic-draft',form)?.values?.notes;
    AUTH.user=original;
    const legacy=document.createElement('form');legacy.dataset.form='synthetic-legacy-identity';
    legacy.innerHTML='<input type="hidden" name="patientId" value="synthetic-legacy"><textarea name="notes">Synthetic changed legacy form</textarea>';
    document.body.appendChild(legacy);
    const legacyKey=DRAFT_STORAGE_PREFIX+sha256Hex(legacyDraftKey('synthetic-legacy-identity',legacy));
    const legacyRaw=JSON.stringify({form:'synthetic-legacy-identity',ownerId:original.id,context:draftContext(legacy),values:{notes:'Synthetic older copy'}});
    localStorage.setItem(legacyKey,legacyRaw);
    const legacyResult={restored:!!loadDraft('synthetic-legacy-identity',legacy),warning:readDeviceDraft('synthetic-legacy-identity',legacy).legacyHeld,
      listed:deviceDraftsFor(original).entries.some(e=>e.value.form==='synthetic-legacy-identity'),
      discoverWarning:deviceDraftsFor(original).legacyHeld,saved:saveDraft('synthetic-legacy-identity',legacy),
      cleared:clearDraft('synthetic-legacy-identity',legacy),preserved:localStorage.getItem(legacyKey)===legacyRaw};
    localStorage.removeItem(legacyKey);legacy.remove();
    const oldPeek=Store.peek;Store.peek=()=>({ok:false});
    let failedRead;
    try{failedRead={read:readDeviceDraft('synthetic-draft',form).ok,save:saveDraft('synthetic-draft',form),clear:clearDraft('synthetic-draft',form)};}
    finally{Store.peek=oldPeek;AUTH.user=original;}
    return {other,sameCanonical,legacyResult,failedRead,preserved:localStorage.getItem(deviceKey)===raw};
  });
  for(const other of identityDrafts.other)assert.deepEqual(other,{restored:false,listed:false,discarded:false,preserved:true});
  assert.equal(identityDrafts.sameCanonical,'Synthetic notes for B');
  assert.deepEqual(identityDrafts.legacyResult,{restored:false,warning:true,listed:false,discoverWarning:true,saved:false,cleared:false,preserved:true});
  assert.deepEqual(identityDrafts.failedRead,{read:false,save:false,clear:false});assert.equal(identityDrafts.preserved,true);
  await page.evaluate(()=>{window.__draftStoreDel=Store.del;Store.del=k=>String(k).startsWith(DRAFT_STORAGE_PREFIX)?undefined:window.__draftStoreDel(k);});
  await page.locator('[data-act="discard-draft"]').click();
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for B','a failed discard keeps the sheet open');
  assert.match(await page.locator('.toasts').innerText(),/draft not discarded/i);
  await page.evaluate(()=>{Store.del=window.__draftStoreDel;});
  const bItem=await page.evaluate(()=>WORKSPACE_DRAFTS.itemsFor(AUTH.user).find(x=>x.source==='form'&&x.rawKey.includes('synthetic-b')));
  assert.ok(bItem,'the dashboard lists the second device draft');
  assert.equal(await page.evaluate(()=>{const original=AUTH.user;AUTH.user={id:'synthetic-other',username:'synthetic.other'};
    try{return WORKSPACE_DRAFTS.itemsFor(AUTH.user).some(x=>String(x.rawKey||'').includes('synthetic-b'));}finally{AUTH.user=original;}}),false,
    'another account cannot discover this owner’s device draft in the dashboard');
  await page.evaluate(()=>{Store.del=k=>String(k).startsWith(DRAFT_STORAGE_PREFIX)?undefined:window.__draftStoreDel(k);});
  await page.evaluate(id=>ACTIONS['draft-discard-item']({id}),bItem.id);
  await page.locator('[data-act="confirm-yes"]').last().click();
  await page.waitForSelector('[aria-label="Discard this device draft?"]',{state:'detached'});
  assert.ok(await page.evaluate(()=>readDeviceDraft('synthetic-draft',document.querySelector('form[data-form="synthetic-draft"]')).value),
    'failed dashboard deletion retains the device draft');
  assert.match(await page.locator('.toasts').innerText(),/draft not discarded/i);
  await page.evaluate(()=>{Store.del=window.__draftStoreDel;});
  await page.evaluate(id=>ACTIONS['draft-discard-item']({id}),bItem.id);
  await page.locator('[data-act="confirm-yes"]').last().click();
  await page.waitForSelector('[aria-label="Discard this device draft?"]',{state:'detached'});
  assert.equal(await page.evaluate(()=>readDeviceDraft('synthetic-draft',document.querySelector('form[data-form="synthetic-draft"]')).value),null,
    'dashboard discard removes the independent copy, not just the workspace index');
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic notes for B','discarding a saved draft does not close an open form');

  // Simulate a quota/storage failure. Cancel offers an explicit discard and
  // leaves the form intact if the person declines; it cannot claim a draft.
  await page.locator('[name="notes"]').fill('Synthetic newer unsent entry');
  await page.evaluate(()=>{window.__draftStoreSet=Store.set;Store.set=(k,v)=>String(k).startsWith(DRAFT_STORAGE_PREFIX)?false:window.__draftStoreSet(k,v);});
  page.once('dialog',dialog=>dialog.dismiss());
  await page.locator('.modal-f [data-act="close-modal"]').click();
  assert.equal(await page.locator('[name="notes"]').inputValue(),'Synthetic newer unsent entry');
  assert.equal(await page.evaluate(()=>unsubmittedFormPending()),true);
  await page.evaluate(()=>{Store.set=window.__draftStoreSet;});
  const beforeExpiry=await page.evaluate(()=>(DB.db.audit||[]).filter(a=>a.action==='auth.logout'||a.action==='session.expired').length);
  await page.evaluate(()=>SESSION.expire('server'));
  await page.waitForFunction(()=>!AUTH.user);
  assert.equal(await page.evaluate(()=>(DB.db.audit||[]).filter(a=>a.action==='auth.logout'||a.action==='session.expired').length),beforeExpiry,
    'hosted expiry does not append local audit events after the session ends');
  assert.match(await page.locator('.toasts').innerText(),/unfinished form.*not submitted/is);
  assert.deepEqual(errors,[]);
  console.log('Form transition browser: dirty-form sign-out/switch/reload guards, record-scoped drafts, secret omission, failed retention and expiry warning passed.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
