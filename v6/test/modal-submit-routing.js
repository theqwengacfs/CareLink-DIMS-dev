/* Synthetic modal form routing: no records or accounts are written. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const c=makeCtx();
c.run(`DB.db=DB.blank(); AUTH.user={id:'synthetic-user',username:'synthetic.user'}; DEMO_PREVIEW.active=false;
  globalThis.__submitted=0;globalThis.__native=0;globalThis.__valid=true;
  FORMS['synthetic-form']=()=>{__submitted++};
  globalThis.__formEl={dataset:{form:'synthetic-form'},closest(){return this},
    requestSubmit(){__native++;if(__valid)onSubmit({target:this,preventDefault(){}})}};
  const oldQuery=document.querySelector;document.querySelector=sel=>sel==='form[data-form="synthetic-form"]'?__formEl:oldQuery(sel);`);
c.run(`ACTIONS.submit({form:'synthetic-form'})`);
assert.equal(c.run('__native'),1);assert.equal(c.run('__submitted'),1,'footer invokes the ordinary submit handler');
c.run(`APPX.lastAct=null;__valid=false;ACTIONS.submit({form:'synthetic-form'})`);
assert.equal(c.run('__submitted'),1,'native validation blocks invalid submission');
c.run(`APPX.lastAct=null;__valid=true;delete __formEl.requestSubmit;__formEl.reportValidity=()=>false;ACTIONS.submit({form:'synthetic-form'})`);
assert.equal(c.run('__submitted'),1,'fallback honors failed validation');
c.run(`APPX.lastAct=null;__formEl.reportValidity=()=>true;ACTIONS.submit({form:'synthetic-form'})`);
assert.equal(c.run('__submitted'),2,'validated fallback uses the same form dispatch');
c.run(`APPX.lastAct=null;DEMO_PREVIEW.active=true;ACTIONS.submit({form:'synthetic-form'})`);
assert.equal(c.run('__submitted'),2,'read-only preview cannot submit');
c.run(`DEMO_PREVIEW.active=false;ACTIONS.submit({form:'synthetic-form"]'});ACTIONS.submit({form:'missing-form'})`);
assert.equal(c.run('__submitted'),2,'unknown or malformed form identifiers do not dispatch');
console.log('Modal submit routing: native validation, fallback, preview restriction and malformed IDs passed.');
