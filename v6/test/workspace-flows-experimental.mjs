/* Isolated synthetic unit tests. This is not hosted workflow acceptance. */
import assert from 'node:assert/strict';
import {readWorkspaceFlows,searchWorkspacePatients,workspaceFlowCommand} from '../../api/workspace-flows.mjs';
import {clinicalFixture} from './clinical-api-fixture.mjs';
const accounts=[
 {id:'mcm',username:'mcm',roleId:'mcm',countyId:'kisumu'},
 {id:'admin',username:'admin',roleId:'countyadmin',countyId:'kisumu'},
 {id:'ccc',username:'ccc',roleId:'ccc.clinician',countyId:'kisumu'},
 {id:'field',username:'field',roleId:'caregiver',countyId:'kisumu',areaIds:['a']},
 {id:'other',username:'other',roleId:'caregiver',countyId:'homabay',areaIds:['a']},
 {id:'recipient',username:'recipient',roleId:'assistant',countyId:'kisumu'},
].map(u=>({...u,status:'active',active:true}));
const db={users:accounts,patients:[{id:'patient',countyId:'kisumu',areaId:'a',name:'Synthetic patient'}]};
const scope=id=>{const u=accounts.find(x=>x.id===id);return {...u,userId:u.id,areaIds:u.areaIds||[]};};
let ledger,sequence=0;
function send(actor,command,payload,requestId){
 const id=++sequence;const opts={requestId:requestId||`request-test-${id}`,digest:JSON.stringify(payload),now:'2030-01-01T00:00:00Z',id:prefix=>`${prefix}-${id}`};
 const result=workspaceFlowCommand(ledger,scope(actor),db,command,payload,opts);if(result.ok&&!result.duplicate)ledger=result.ledger;return result;
}
assert.equal(send('ccc','referral.submit',{patientId:'patient',facility:'Facility',notes:'Synthetic'}).code,'desk_not_authorized');
assert.equal(send('admin','desk.authorize',{id:'ccc'}).code,'desk_order');
assert.equal(send('other','desk.permit',{id:'ccc'}).status,403);
assert.equal(send('mcm','desk.permit',{id:'ccc'}).ok,true);
assert.equal(send('admin','desk.authorize',{id:'ccc'}).ok,true);
// Search all 4,444 synthetic rows in bounded pages, never an arbitrary first
// 200; callers in another county, without a desk or with an ambiguous patient
// ID cannot use it to retrieve those rows.
const largeDb={...db,patients:Array.from({length:4444},(_,i)=>({id:`synthetic-${String(i).padStart(4,'0')}`,name:`Synthetic case ${String(i).padStart(4,'0')}`,code:`SYN-${i}`,countyId:i%2?'kisumu':'homabay',areaId:'a'}))};
largeDb.patients.push({...largeDb.patients[1]});
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'sy').code,'query_short');
assert.equal(searchWorkspacePatients(ledger,scope('admin'),largeDb,'synthetic').status,403);
assert.equal(searchWorkspacePatients(null,scope('ccc'),largeDb,'synthetic').status,403);
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic',-1).code,'offset_invalid');
let offset=0,found=[];
do {const result=searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic',offset);assert.equal(result.ok,true);assert.ok(result.patients.length<=50);found.push(...result.patients);offset=result.nextOffset;}while(offset!==null);
assert.equal(found.length,2221);assert.ok(found.some(p=>p.id==='synthetic-4443'));assert.ok(!found.some(p=>p.id==='synthetic-0001'));
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic-4442').patients.length,0,'other-county patient is not returned');
assert.equal(searchWorkspacePatients(ledger,scope('ccc'),largeDb,'synthetic-4443').patients.length,1);
assert.equal(searchWorkspacePatients({...ledger,desks:[...ledger.desks,ledger.desks[0]]},scope('ccc'),largeDb,'synthetic').code,'workflow_invalid');
const payload={patientId:'patient',facility:'Synthetic hospital',notes:'Synthetic referral'};
const first=send('ccc','referral.submit',payload,'synthetic-referral-1');assert.equal(first.ok,true);
assert.equal(send('ccc','referral.submit',payload,'synthetic-referral-1').duplicate,true);
assert.equal(send('ccc','referral.submit',{...payload,notes:'changed'},'synthetic-referral-1').status,409);
assert.equal(readWorkspaceFlows(ledger,scope('field'),db).referrals.length,0);
assert.equal(send('admin','referral.approve',{id:first.id}).status,403);
assert.equal(send('mcm','referral.approve',{id:first.id}).ok,true);
assert.equal(readWorkspaceFlows(ledger,scope('field'),db).referrals.length,1);
assert.equal(readWorkspaceFlows(ledger,scope('other'),db).referrals.length,0);
const draft=send('admin','report.save',{title:'Synthetic report',body:'Version one',recipientId:'recipient'});assert.equal(draft.ok,true);
assert.equal(readWorkspaceFlows(ledger,scope('other'),db).reports.length,0);
assert.equal(send('admin','report.publish',{id:draft.id,version:1}).ok,true);
assert.equal(send('admin','report.save',{id:draft.id,version:1,title:'Updated',body:'Version two',recipientId:'recipient'}).ok,true);
assert.equal(send('admin','report.publish',{id:draft.id,version:1}).status,409);
const visible=readWorkspaceFlows(ledger,scope('recipient'),db).reports[0];
assert.equal(visible.body,'Version two');assert.equal(visible.publications[0].body,'Version one');
const fixture=await clinicalFixture();
for(const token of ['',fixture.tokens.chief]){
 for(const path of ['workspace-flows','workspace-flows/patients?q=synthetic']){
  const r=await fixture.call(path,{token});assert.equal(r.status,404,'experimental endpoint is unavailable in live namespace');
 }
}
console.log('Experimental workspace workflow unit checks passed; live route remains disabled.');
