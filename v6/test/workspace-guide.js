/* Synthetic-only scoped guide checks. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx();
run('DB.load();DB.seedDemo()');
const results=JSON.parse(run(`JSON.stringify(DB.db.users.map(u=>{
 const pages=navModel(u).flatMap(g=>g.items).map(x=>x.id);
 const guide=workspaceGuide(u,'home');
 const deniedForm=workspaceGuide(u,'forms');
 return {guide,hasForms:pages.includes('forms'),deniedForm};
}))`));
assert.ok(results.length>=20);
for(const r of results){
 assert.match(r.guide,/unconfirmed saves|work is unconfirmed/i);
 assert.match(r.guide,/offline clinical storage/i);
 if(!r.hasForms) assert.doesNotMatch(r.deniedForm,/Blank sheets are templates/);
}
const contextual=JSON.parse(run(`JSON.stringify(DB.db.users.flatMap(u=>{
 const pages=navModel(u).flatMap(g=>g.items).map(p=>p.id);
 return ['requests','liaison','recon','pharmacy','tbcare','presence','patients'].map(id=>({id,visible:pages.includes(id),guide:workspaceGuide(u,id)}));
}))`));
const tipPatterns={requests:/A request status/,liaison:/Check assignments/,recon:/supporting evidence/,pharmacy:/original prescription/,tbcare:/Legacy schedules/,presence:/Location sharing is paused/,patients:/missing value/};
for(const r of contextual){
 if(r.visible) assert.match(r.guide,tipPatterns[r.id]);
 else assert.doesNotMatch(r.guide,tipPatterns[r.id]);
}
assert.ok(contextual.some(r=>r.visible&&r.id==='requests'));
assert.ok(contextual.some(r=>r.visible&&r.id==='pharmacy'));
run(`globalThis.guideOptions=null;openModal=o=>guideOptions=o;AUTH.user=null;ACTIONS['workspace-tips']();`);
assert.equal(run('guideOptions'),null,'no session means no guide modal');
run(`AUTH.user=DB.db.users.find(u=>u.roleId==='countyadmin');APPX.view='home';ACTIONS['workspace-tips']();`);
assert.equal(run('guideOptions.title'),'Workspace guide');
assert.match(run('guideOptions.footer'),/close-modal/);
run(`window.innerWidth=1366;DB.db.personalPrefs[AUTH.user.id]={navRail:true,navAutoFold:true};
 NAVP._tempOpen=false;NAVP._workspaceEngaged=false;
 globalThis.guideButton={dataset:{act:'workspace-tips'},closest(s){return s==='#npane'?{}:null}};
 onClick({target:{closest(s){return s==='[data-act]'?guideButton:null}},preventDefault(){}});`);
assert.equal(run('NAVP.effectiveRail(AUTH.user,APPX.view)'),false,'a guide icon opens the folded pane');
run("NAVP._hoveringPane=false;NAVP.foldForWorkspace('wheel')");
assert.equal(run('NAVP.effectiveRail(AUTH.user,APPX.view)'),true,'subsequent workspace scrolling folds it');
assert.match(run('workspaceGuide(AUTH.user,\"<img src=x onerror=1>\")'),/navigation pane/);
run(`globalThis.__saves=0;globalThis.__oldSave=DB.save;DB.save=()=>{__saves++};
 DB.db.personalPrefs[AUTH.user.id]={navAutoFold:true};NAVP.enableAutoFold(AUTH.user);`);
assert.equal(run('__saves'),1,'pin preference uses one persistence operation');
run(`DB.save=__oldSave;DB.db.personalPrefs[AUTH.user.id]={navAutoFold:true};NAVP._tempOpen=true;NAVP._workspaceEngaged=false;NAVP._hoveringPane=false;
 globalThis.__railUpdates=0;globalThis.__oldSync=NAVP.syncDomRail;NAVP.syncDomRail=()=>__railUpdates++;
 for(let i=0;i<100;i++) NAVP.foldForWorkspace('wheel');NAVP.syncDomRail=__oldSync;`);
assert.equal(run('__railUpdates'),1,'repeated wheel events do not keep mutating the folded shell');
console.log(`Workspace guide: ${results.length} synthetic accounts, restricted-view fallback, unauthenticated guard and safe sync language passed.`);
