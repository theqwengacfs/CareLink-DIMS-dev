/* Simulated DOM: a search popover outside the app root must not survive logout. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');
const events=[];let panel=null;
const node=()=>({style:{},dataset:{},classList:{add(){},remove(){},contains(){return false}},setAttribute(){},focus(){},querySelector(){return null},querySelectorAll(){return[]},remove(){if(this===panel)panel=null},innerHTML:''});
const root=node();
const doc={addEventListener:(name,fn)=>events.push({name,fn}),querySelector:s=>s==='#searchPanel'?panel:s==='#root'?root:null,querySelectorAll:()=>[],createElement:()=>node(),body:{appendChild(n){panel=n}},documentElement:{setAttribute(){},style:{setProperty(){}}}};
const {run}=makeCtx({document:doc});run(`DB.load();DB.seedDemo();AUTH.user=DB.db.users.find(u=>u.roleId==='director');`);
const listener=events.find(x=>x.name==='input'&&String(x.fn).includes("'#searchPanel'"));assert(listener);
const input={dataset:{},value:'dem',matches:s=>s==='[data-search]'};
listener.fn({target:input});assert(panel);assert.match(panel.innerHTML,/Search results/);
input.value='d';listener.fn({target:input});assert.equal(panel,null,'short query must remove stale results');
input.value='dem';listener.fn({target:input});assert(panel);
run('AUTH.logout()');assert.equal(panel,null,'logout removes results outside app root');
console.log('search-session-containment: query clearing and logout remove stale results');
