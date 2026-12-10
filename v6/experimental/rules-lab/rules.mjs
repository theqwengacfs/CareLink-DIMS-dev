/* Fictional in-memory rules exercise only. No authentication, storage or clinical use. */
export const ACTORS=Object.freeze({
 psc:'PSC desk',mcm:'Medical case manager',county:'County administrator',caregiver:'Caregiver',
 author:'Report author',supervisor:'Named report recipient',other:'Unrelated staff member',
 pharmacist:'Pharmacy tester',alice:'Contributor A',bob:'Contributor B',welfare:'Welfare officer',
 otherCounty:'Other-county tester'
});
export const LABELS=Object.freeze({
 'referral.submit':'PSC submits fictional referral', 'referral.approve':'MCM approves referral',
 'account.approve':'MCM permits desk authorisation', 'account.authorize':'County admin authorises desk',
 'report.share':'Share draft with named recipient', 'report.publish':'Publish snapshot to named recipient',
 'supply.partial':'Record a partial supply', 'supply.complete':'Record remaining supply'
});
export function initialState(){return {
 revision:0, audit:[],
 referral:{id:'REF-TEST-1',county:'test-county',status:'draft',patient:'Fictional Case 1'},
 desk:{county:'test-county',mcmApproved:false,authorized:false},
 report:{owner:'author',title:'Fictional department report',body:'Example information for testing only.',revision:1,recipient:null,published:null},
 order:{id:'ORDER-TEST-1',quantity:6,supplied:0,events:[]},
 welfare:[{owner:'alice',label:'Contributor A',entries:[{id:'A-1',type:'example contribution',amount:200}]},
          {owner:'bob',label:'Contributor B',entries:[{id:'B-1',type:'example contribution',amount:150}]}]
};}
const denied=(state,reason)=>({ok:false,reason,state});
export function dispatch(state,actor,action,expectedRevision=state?.revision){
 if(!state || !Object.hasOwn(ACTORS,actor) || !Object.hasOwn(LABELS,action))return denied(state,'Unknown actor or action.');
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==state.revision)return denied(state,'Stale version: review current state before retrying.');
 const next=structuredClone(state);let message='';
 switch(action){
 case 'referral.submit':
  if(actor!=='psc'||state.referral.status!=='draft')return denied(state,'Only the example PSC can submit the draft once.');
  next.referral.status='submitted';message='Submitted for MCM review; field visibility is not yet granted.';break;
 case 'referral.approve':
  if(actor!=='mcm'||state.referral.status!=='submitted')return denied(state,'Only the MCM may approve a submitted referral.');
  next.referral.status='approved';message='MCM approval recorded for this example.';break;
 case 'account.approve':
  if(actor!=='mcm'||state.desk.mcmApproved)return denied(state,'MCM permission is required and can be recorded only once.');
  next.desk.mcmApproved=true;message='MCM permits the county administrator to authorise the example desk.';break;
 case 'account.authorize':
  if(actor!=='county'||!state.desk.mcmApproved||state.desk.authorized)return denied(state,'The county administrator needs prior MCM permission; repeat authorisation is refused.');
  next.desk.authorized=true;message='Example desk marked authorised; no real account was created.';break;
 case 'report.share':
  if(actor!==state.report.owner||state.report.recipient)return denied(state,'Only the author can share this draft, once, with the named example recipient.');
  next.report.recipient='supervisor';next.report.revision++;message='Draft shared with the named example recipient.';break;
 case 'report.publish':
  if(actor!==state.report.owner||state.report.recipient!=='supervisor'||state.report.published)return denied(state,'Only the author can publish after selecting the example recipient.');
  next.report.published={title:state.report.title,body:state.report.body,sourceRevision:state.report.revision,recipient:state.report.recipient};
  message='A separate immutable example snapshot was published to the named recipient.';break;
 case 'supply.partial':
  if(actor!=='pharmacist'||state.order.supplied!==0)return denied(state,'Only the example pharmacy tester may record the first partial supply.');
  next.order.supplied=3;next.order.events.push({quantity:3,note:'Example partial supply; remaining quantity requires follow-up.'});message='Three example units recorded; three remain unrecorded.';break;
 case 'supply.complete':
  if(actor!=='pharmacist'||state.order.supplied!==3)return denied(state,'The remaining example supply is available only after the partial event.');
  next.order.supplied=6;next.order.events.push({quantity:3,note:'Example remaining supply.'});message='Remaining three example units recorded.';break;
 }
 next.revision++;next.audit.push({revision:next.revision,actor,action});return {ok:true,state:next,message};
}
/* UI filtering only: the whole fictional fixture is present in the browser. */
export function view(state,actor){
 if(!Object.hasOwn(ACTORS,actor))return null;
 const sameCounty=['psc','mcm','county','caregiver'].includes(actor);
 const referral=sameCounty && (actor!=='caregiver'||state.referral.status==='approved')?structuredClone(state.referral):null;
 const desk=['mcm','county'].includes(actor)?structuredClone(state.desk):null;
 const draft=actor===state.report.owner || actor===state.report.recipient?{title:state.report.title,body:state.report.body,revision:state.report.revision}:null;
 const published=state.report.published && (actor===state.report.owner||actor===state.report.published.recipient)?structuredClone(state.report.published):null;
 const order=actor==='pharmacist'?structuredClone(state.order):null;
 const welfare=state.welfare.filter(r=>r.owner===actor||actor==='welfare').map(r=>structuredClone(r));
 return {referral,desk,draft,published,order,welfare};
}
