/* Isolated trial only: a bounded synthetic boolean register demonstrating an
   actor-bound, idempotent server receipt. It is NOT a generic sync endpoint. */
import {createHash} from 'node:crypto';
const MAX=2000;
const hex64=/^[0-9a-f]{64}$/;
const hex32=/^[0-9a-f]{32}$/;
const plain=o=>o && typeof o==='object' && !Array.isArray(o);
const exact=(o,keys)=>plain(o) && Object.keys(o).sort().join(',')===keys.slice().sort().join(',');
const goodActor=a=>typeof a==='string' && a.length>0 && a.length<=160 && !['__proto__','constructor','prototype'].includes(a);
const digestInput=(expectedVersion,value)=>createHash('sha256').update(JSON.stringify({version:1,expectedVersion,value})).digest('hex');
const validLedger=l=>{
 if(!exact(l,['version','records','receipts']) || l.version!==1 || !Array.isArray(l.records) || !Array.isArray(l.receipts) || l.records.length>MAX || l.receipts.length>MAX)return false;
 const ids=new Set(),actors=new Set(),versions=new Map(),values=new Map();
 for(const r of l.records){
  if(!exact(r,['actor','version','value']) || !goodActor(r.actor) || actors.has(r.actor) || !Number.isSafeInteger(r.version) || r.version<1 || typeof r.value!=='boolean')return false;
  actors.add(r.actor);
 }
 let previousRev=0;
 for(const r of l.receipts){
  if(!exact(r,['id','actor','digest','resultVersion','commitRev']) || typeof r.id!=='string' || !hex32.test(r.id) || ids.has(r.id) || !goodActor(r.actor) ||
    typeof r.digest!=='string' || !hex64.test(r.digest) || !Number.isSafeInteger(r.resultVersion) || r.resultVersion!==(versions.get(r.actor)||0)+1 ||
    !Number.isSafeInteger(r.commitRev) || r.commitRev<=previousRev)return false;
  const priorVersion=r.resultVersion-1;
  const yes=digestInput(priorVersion,true),no=digestInput(priorVersion,false);
  if(r.digest!==yes && r.digest!==no)return false;
  ids.add(r.id);versions.set(r.actor,r.resultVersion);values.set(r.actor,r.digest===yes);previousRev=r.commitRev;
 }
 return versions.size===actors.size && l.records.every(r=>versions.get(r.actor)===r.version && values.get(r.actor)===r.value);
};
const bad=(status,code)=>({ok:false,status,code});
export function runTrialReceipt(ledger,actor,input,nextRev){
 if(!goodActor(actor))return bad(403,'scope_denied');
 if(!exact(input,['requestId','expectedVersion','value']) || typeof input.requestId!=='string' || !hex32.test(input.requestId) ||
    !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion<0 || typeof input.value!=='boolean')return bad(400,'invalid_operation');
 if(!Number.isSafeInteger(nextRev) || nextRev<1)return bad(503,'invalid_revision');
 const data=ledger===undefined ? {version:1,records:[],receipts:[]} : ledger;
 if(!validLedger(data))return bad(503,'pilot_state_invalid');
 if(data.receipts.length && nextRev<=data.receipts[data.receipts.length-1].commitRev)return bad(503,'invalid_revision');
 const digest=digestInput(input.expectedVersion,input.value);
 const previous=data.receipts.find(r=>r.id===input.requestId);
 if(previous){
  if(previous.actor!==actor || previous.digest!==digest)return bad(409,'request_id_conflict');
  return {ok:true,duplicate:true,receipt:{id:previous.id,digest:previous.digest,resultVersion:previous.resultVersion,commitRev:previous.commitRev}};
 }
 const existing=data.records.find(r=>r.actor===actor);
 const version=existing?existing.version:0;
 if(version!==input.expectedVersion)return bad(409,'version_conflict');
 if(version>=Number.MAX_SAFE_INTEGER || data.receipts.length>=MAX || (!existing && data.records.length>=MAX))return bad(503,'pilot_capacity');
 const resultVersion=version+1;
 const receipt={id:input.requestId,actor,digest,resultVersion,commitRev:nextRev};
 const records=data.records.map(r=>r.actor===actor?{actor,version:resultVersion,value:input.value}:r);
 if(!existing)records.push({actor,version:resultVersion,value:input.value});
 const next={version:1,records,receipts:[...data.receipts,receipt]};
 return {ok:true,duplicate:false,ledger:next,receipt:{id:receipt.id,digest,resultVersion,commitRev:nextRev}};
}
