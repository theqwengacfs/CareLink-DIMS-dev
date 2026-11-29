/* Synthetic food policy and legacy-pause regression tests. No real prices or records. */
const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
let checks=0;
function test(name,fn){fn();checks++;console.log('  ok  '+name);}
const json=expr=>JSON.parse(run(`JSON.stringify(${expr})`));
run(`DB.db=DB.blank();AUTH.user={id:'synthetic-proc',username:'procurement',roleId:'procurement',countyId:'kisumu',status:'active'};
 DB.db.foodProtocol={settings:{anchorWeek:'2026-W03'},orders:[{id:'synthetic-retained',weekKey:'2026-W03',grandTotal:123}],bagLog:[{patientId:'synthetic-case',week:'2026-W03',bag:'BG1'}]};
 DB.save=()=>{};DB.persistState=()=>{};render=()=>{};`);

test('Bag 1 and Bag 2 contain the exact requested quantities',()=>{
 const one=json(`LOMAMO_FOOD_POLICY.recipe('BG1').household`);
 const two=json(`LOMAMO_FOOD_POLICY.recipe('BG2').household`);
 assert.deepEqual(one,[['Cabbage','1 cabbage'],['Tomatoes','5 tomatoes'],['Fruit (oranges or mangoes)','5 fruits'],['Onions','5 onions'],['Cooking oil','250 ml'],['Rice','1 kg'],['Green grams','1 kg'],['Irish potatoes','1 tin'],['Milk','4 packets of 400 ml'],['Boiled eggs','2 eggs'],['Omena','1 tin']]);
 assert.deepEqual(two,[['Cabbage','1 cabbage'],['Tomatoes','5 tomatoes'],['Fruit (oranges or mangoes)','5 fruits'],['Onions','5 onions'],['Cooking oil','250 ml'],['Rice','1 kg'],['Beans','1 kg'],['Milk','4 packets of 500 ml'],['Boiled eggs','2 eggs']]);
});
test('Special household and admitted patient portions are separate without invented items',()=>{
 const special=json(`LOMAMO_FOOD_POLICY.recipe('SPECIAL')`),bag1=json(`LOMAMO_FOOD_POLICY.recipe('BG1')`);
 assert.deepEqual(special.household,bag1.household.filter(x=>!['Milk','Boiled eggs'].includes(x[0])));
 assert.deepEqual(special.hospital,[['Milk','4 packets of 400 ml'],['Boiled eggs','2 eggs']]);
});
test('Family and Couple use either requested base and do not assume the extra packet size',()=>{
 for(const kind of ['FAMILY','COUPLE'])for(const base of ['BG1','BG2']){
  const out=json(`LOMAMO_FOOD_POLICY.recipe('${kind}','${base}')`),recipe=json(`LOMAMO_FOOD_POLICY.recipe('${base}')`);
  assert.deepEqual(out.household.slice(0,-2),recipe.household);
  assert.deepEqual(out.household.slice(-2),[['Additional milk','4 packets (packet size not specified)'],['Additional boiled eggs','2 eggs']]);
  assert.deepEqual(out.hospital,[]);
 }
 assert.equal(run(`LOMAMO_FOOD_POLICY.recipe('FAMILY',null)`),null);
});
test('anchored alternate weeks work across ISO year and 53-week boundaries',()=>{
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2020-W53','BG1','2021-W01')`),'BG2');
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2020-W53','BG1','2021-W02')`),'BG1');
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2021-W01','BG2','2020-W53')`),'BG1');
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2025-W53','BG1','2026-W01')`),null);
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2026-W01','','2026-W02')`),null);
 assert.equal(run(`LOMAMO_FOOD_POLICY.weeklyBag('2026-W00','BG1','2026-W01')`),null);
});
test('legacy screen and direct actions do not present orders or alter retained records',()=>{
 const before=run('JSON.stringify(DB.db.foodProtocol)');
 const html=run(`MONDAY_PROTOCOL_UI.render(AUTH.user,{tab:'budget',week:'2026-W03'})`);
 assert.match(html,/Legacy calculator paused/);assert.match(html,/not an approved budget/);assert.match(html,/Outpatients do not receive/);
 assert.match(html,/packet size has not been specified/);assert.doesNotMatch(html,/foodprotocol-close|foodprotocol-price-save/);
 for(const action of ['foodprotocol-save','foodprotocol-price-save','foodprotocol-close','foodprotocol-reopen','foodprotocol-prices','foodprotocol-print'])run(`ACTIONS['${action}']({county:'kisumu',week:'2026-W03'})`);
 assert.equal(run('JSON.stringify(DB.db.foodProtocol)'),before);
});
test('meeting and procurement initialization never invents agendas, notes, requests or patient figures',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-secretary',name:'Synthetic secretary',roleId:'assistant',countyId:'kisumu',status:'active'};
 DB.save=()=>{};render=()=>{};MONDAY_PROC.ensureStore();`);
 for(const key of ['mondayAgendas','mondayNotes','mondayProposals','procRequisitions'])assert.equal(r(`DB.db.${key}.length`),0,key);
 assert.equal(r(`Object.keys(DB.db.foodCalcState).length`),0);
 assert.equal(r(`MONDAY_PROC.runProcessingEngine('kisumu',AUTH.user)`),null);
 assert.equal(r(`DB.db.mondayAgendas.length`),0);
 r(`DB.db.mondayAgendas.push({id:'synthetic-homa-only',countyId:'homabay',weekOf:'2028-01-03',chair:'Synthetic Homa chair',items:[{topic:'Synthetic Homa item'}]});`);
 const pack=JSON.parse(r(`JSON.stringify(MONDAY_PROC.buildSecretaryMasterPack('kisumu'))`));
 assert.equal(pack.masterItems.length,0);assert.equal(pack.weekOf,'');assert.equal(pack.foodCalc,null);
 assert.equal(r(`MONDAY_PROC.runProcessingEngine('kisumu',AUTH.user)`),null);
 assert.equal(r(`DB.db.mondayAgendas[0].id`),'synthetic-homa-only');
});
test('stale requisition shortcuts cannot create or approve a legacy purchase',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-proc',roleId:'procurement',countyId:'kisumu',status:'active'};
 DB.db.procRequisitions=[{id:'synthetic-old',countyId:'kisumu',status:'approved',amountKes:100}];
 globalThis.messages=[];toast=(...args)=>messages.push(args);`);
 const before=r('JSON.stringify(DB.db)');
 r(`ACTIONS['proc-req-modal']({county:'kisumu'});ACTIONS['proc-req-save']()`);
 assert.equal(r('JSON.stringify(DB.db)'),before);
 assert.match(r('messages[0][0]'),/paused/i);assert.match(r('messages[1][1]'),/No requisition or approval was created/);
});
test('legacy meeting processing and reopen retain proposals, minutes and prior outputs unchanged',()=>{
 const {run:r}=makeCtx({setTimeout:()=>0,clearTimeout(){}});
 r(`DB.db=DB.blank();AUTH.user={id:'synthetic-secretary',name:'Synthetic secretary',roleId:'assistant',countyId:'kisumu',status:'active'};APPX.params={};
 DB.db.mondayAgendas=[{id:'synthetic-agenda',countyId:'kisumu',weekOf:'2028-02-07',title:'Synthetic agenda',chair:'Synthetic chair',pushedBy:'Synthetic secretary',venue:'Synthetic office',items:[],sittingStatus:'closed_processed'}];
 DB.db.mondayProposals=[{id:'synthetic-proposal',countyId:'kisumu',status:'proposed',title:'Synthetic proposal'}];
 DB.db.mondayProcessedPlans={kisumu:{executiveSummary:'Synthetic retained plan',directives:[{deptLabel:'Synthetic department',directive:'<img src=x onerror=alert(1)>'}],actionItems:[{ref:'SYN-ACTION',task:'Synthetic retained action',owner:'Synthetic owner',due:'2028-02-09',status:'dispatched'}]}};
 DB.db.mondayMinutesLedger={kisumu:{keyResolutions:'Synthetic prior minutes'}};MONDAY_PROC.ensureStore();
 globalThis.messages=[];toast=(...args)=>messages.push(args);DB.save=()=>{throw Error('No save permitted')};`);
 const before=r('JSON.stringify(DB.db)');
 assert.equal(r(`MONDAY_PROC.runProcessingEngine('kisumu',AUTH.user)`),null);
 r(`ACTIONS['monday-close-and-process']({county:'kisumu'});ACTIONS['monday-reopen-sitting']({county:'kisumu'})`);
 assert.equal(r('JSON.stringify(DB.db)'),before,'legacy action paths do not alter retained history');
 assert.match(r('messages[0][0]'),/paused/i);
 const html=r(`MONDAY_PROC.render(AUTH.user,{tab:'engine',county:'kisumu'})`);
 assert.match(html,/Legacy automatic processing paused/);assert.match(html,/Synthetic retained plan/);
 assert.match(html,/Synthetic retained action/);assert.match(html,/Synthetic owner/);assert.match(html,/unverified/);
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<img src=x onerror=alert\(1\)>/);
 assert.doesNotMatch(html,/data-act="monday-close-and-process"|Processed &amp; Dispatched/);
 assert.equal(r('JSON.stringify(DB.db)'),before);
});
test('retained requisitions remain accessible only in the client county scope',()=>{
 run(`AUTH.user={id:'synthetic-proc',username:'procurement',roleId:'procurement',countyId:'kisumu',status:'active'};
 DB.db.procRequisitions=[{id:'synthetic-retained-ksm',countyId:'kisumu',category:'Synthetic retained record',amountKes:100},
 {id:'synthetic-retained-homa',countyId:'homabay',category:'Synthetic other county',amountKes:200}];`);
 const html=run(`MONDAY_PROC.renderFoodBudget(AUTH.user,{})`);
 assert.match(html,/synthetic-retained-ksm/);assert.doesNotMatch(html,/synthetic-retained-homa/);assert.match(html,/not independently verified/);
});
test('food policy view remains capability-gated',()=>{
 run(`AUTH.user={id:'synthetic-outsider',roleId:'gov.partner',status:'active'};`);
 assert.match(run(`MONDAY_PROTOCOL_UI.render(AUTH.user)`),/denied|authori/i);
});
console.log(`food policy: ${checks} synthetic groups passed`);
