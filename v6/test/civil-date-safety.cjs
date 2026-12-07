/* Synthetic calendar and malformed-date preservation checks across device timezones. */
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
if(process.argv[2]!=='child'){
  for(const tz of ['UTC','America/New_York','Pacific/Kiritimati','Etc/GMT+12','Africa/Nairobi','Asia/Kolkata']){
    const r=spawnSync(process.execPath,[__filename,'child'],{env:{...process.env,TZ:tz},encoding:'utf8'});
    assert.equal(r.status,0,`${tz}: ${r.stderr||r.stdout}`);
  }
  console.log('Civil date safety: six device time zones, Nairobi midnight, leap dates, ambiguous timestamps and consent-date preservation passed.');
}else{
 const {run,ctx}=require('./dom').makeCtx();
 const val=x=>run(x);
 for(const s of ['2026-12-04','2024-02-29','2000-02-29']){
  assert.equal(val(`dateOnly('${s}')`),s);
  const rendered=val(`fmtDate('${s}')`);
  assert.equal(rendered,val(`fmtDate('${s}',{timeZone:'Pacific/Kiritimati'})`),'options cannot shift a civil date');
 }
 assert.equal(val(`fmtDate('2026-12-04')`),'04 Dec 2026');
 for(const s of ['2026-02-29','2024-02-30','2026-13-01','2026-00-01']){
  assert.equal(val(`dateOnly('${s}')`),'');assert.equal(val(`fmtDate('${s}')`),'-');
 }
 for(const s of ['2026-02-30T00:00:00Z','2026-12-04T02:30:00']){
  assert.equal(val(`dateOnly('${s}')`),'');assert.equal(val(`fmtDate('${s}')`),'-');assert.equal(val(`fmtDateTime('${s}')`),'-');
 }
 assert.equal(val(`dateOnly('2026-12-03T23:30:00Z')`),'2026-12-04');
 assert.equal(val(`dateOnly('2026-12-04T00:30:00+03:00')`),'2026-12-04');
 assert.equal(val(`fmtDate('2026-12-03T23:30:00Z')`),'04 Dec 2026');
 assert.equal(val(`fmtDateTime('2026-12-04')`),'-','a date alone cannot establish a time');
 assert.equal(val('fmtDateTime(null)'),'-');assert.equal(val("fmtDateTime('')"),'-');
 // A malformed retained consent date is neither interpreted nor silently
 // erased when the form submits without an explicitly reviewed replacement.
 val(`DB.db=DB.blank();DB.db.patients=[{id:'synthetic-patient',name:'Synthetic Patient',consent:{date:'2026-02-30',status:'pending',purposes:{care:true},note:'Synthetic retained'}}];
  AUTH.user={id:'synthetic-user',username:'synthetic.user'};globalThis.__toasts=[];toast=(...args)=>__toasts.push(args);`);
 ctx.__form={id:'synthetic-patient',date:'',status:'pending',note:'synthetic'};
 val(`globalThis.__modal=null;openModal=x=>{__modal=x;};mediaActions()['edit-consent']({id:'synthetic-patient'});`);
 assert.match(val(`__modal.body`),/stored consent date could not be interpreted/i);
 const before=val(`JSON.stringify(DB.db.patients[0])`);
 val(`mediaActions()['submit-consent']()`);
 assert.equal(val(`JSON.stringify(DB.db.patients[0])`),before);
 assert.match(val(`JSON.stringify(__toasts)`),/stored consent date was not changed/i);
 val(`DB.save=()=>{};AUDIT.append=()=>{};closeModal=()=>{};render=()=>{};`);
 ctx.__form.date='2026-02-28';val(`mediaActions()['submit-consent']()`);
 assert.equal(val(`DB.db.patients[0].consent.date`),'2026-02-28','a deliberate valid replacement remains possible');
}
