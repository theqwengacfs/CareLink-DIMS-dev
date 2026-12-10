import {ACTORS,LABELS,initialState,dispatch,view} from './rules.mjs';
let state=initialState();const $=id=>document.getElementById(id);
for(const [id,label] of Object.entries(ACTORS)){const option=document.createElement('option');option.value=id;option.textContent=label;$('actor').appendChild(option);}
function text(id,lines){const el=$(id);el.replaceChildren(...lines.map(line=>{const p=document.createElement('p');p.textContent=line;return p;}));}
function render(){
 const actor=$('actor').value,v=view(state,actor);$('revision').textContent=`Exercise version ${state.revision}`;
 text('referral',[v.referral?`Referral: ${v.referral.status} · ${v.referral.patient}`:'Referral not visible to this example role.',v.desk?`Desk: MCM permission ${v.desk.mcmApproved?'given':'pending'} · county authorisation ${v.desk.authorized?'given':'pending'}`:'Desk authorisation is not displayed for this role.']);
 text('report',[v.draft?`Draft: ${v.draft.title} · version ${v.draft.revision}`:'Draft not visible to this example role.',v.published?`Published snapshot: ${v.published.title} · source version ${v.published.sourceRevision}`:'No visible published snapshot.']);
 text('supply',[v.order?`Example ordered: ${v.order.quantity} · recorded supplied: ${v.order.supplied} · remaining: ${v.order.quantity-v.order.supplied}`:'Supply details visible only to the example pharmacy tester.',...(v.order?.events||[]).map(e=>e.note)]);
 text('welfare',v.welfare.length?v.welfare.map(w=>`${w.label}: ${w.entries.length} fictional entry; example amounts only, no balance calculated.`):['No welfare entries visible to this example role.']);
 $('audit').replaceChildren(...state.audit.map(e=>{const li=document.createElement('li');li.textContent=`${e.revision}. ${ACTORS[e.actor]} — ${LABELS[e.action]}`;return li;}));
}
$('actor').addEventListener('change',()=>{$('feedback').textContent='';render();});
$('reset').addEventListener('click',()=>{state=initialState();$('feedback').textContent='The fictional exercise has been reset.';render();});
document.addEventListener('click',event=>{const button=event.target.closest('[data-action]');if(!button)return;const outcome=dispatch(state,$('actor').value,button.dataset.action,state.revision);if(outcome.ok)state=outcome.state;$('feedback').textContent=outcome.ok?outcome.message:outcome.reason;render();});
render();
