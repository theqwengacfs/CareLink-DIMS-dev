/* ============================================================
   recognition.js - C-DIMS coins, usage scores and staff evaluation

   Legacy scoring formulas and catalogue data are retained for review, not
   validated measurements or an authorised ledger. Views and mutations are
   paused until fairness, privacy and operational policies are approved.
   ============================================================ */

const COIN_VALUE = { perPoint:1, monthCap:400 };

const PERKS = [
  { id:'perk-camera',  name:'Camera for a weekend',        cost:120, owner:'media',  note:'Canon SX720 HS, subject to the media department’s booking.' },
  { id:'perk-studio',  name:'Two hours in the studio',     cost:180, owner:'media',  note:'Lighting, backdrop and the lapel microphones.' },
  { id:'perk-laptop',  name:'Laptop for a field day',       cost:150, owner:'it',     note:'Any spare laptop in the ICT register, returned the same evening.' },
  { id:'perk-print',   name:'A3 photo print',              cost:40,  owner:'media',  note:'Printed on the office printer, one per quarter.' },
  { id:'perk-training',name:'Priority training seat',      cost:200, owner:'hr',     note:'First refusal on the next safeguarding or data-protection session.' },
  { id:'perk-parking', name:'Reserved parking for a month',cost:60,  owner:'admin',  note:'The shaded bay beside the kitchen door.' }
];

const BADGE_DETAIL = {
  Platinum:{ tone:'ok', blurb:'90% and above on the current usage indicators; review the evidence before interpreting the score.' },
  Gold:    { tone:'warn', blurb:'75–89% on the current usage indicators; review the evidence before interpreting the score.' },
  Silver:  { tone:'neutral', blurb:'60–74% on the current usage indicators.' },
  Bronze:  { tone:'neutral', blurb:'40–59% on the current usage indicators.' },
  Building:{ tone:'crit', blurb:'Below 40% on the current usage indicators.' }
};

const CREDITS = {
  score(user){ return usageScore(user, DB.db); },
  band(score){ return scoreBand(score); },

  earned(user){
    const c = (DB.db.credits||{})[user.id] || {};
    const events = (DB.db.rewardEvents||[]).filter(e=>e.userId===user.id);
    const awarded = events.filter(e=>e.delta>0).reduce((n,e)=>n+e.delta,0);
    const spent = events.filter(e=>e.delta<0).reduce((n,e)=>n+Math.abs(e.delta),0);
    return { awarded, spent, manual: c.manual||0, balance: Math.max(0, awarded - spent + (c.manual||0)),
             events: events.slice().sort((a,b)=>new Date(b.at)-new Date(a.at)) };
  },

  // Client-generated awards and redemptions are not a server-owned ledger.
  award(userId, delta, reason, by){ return null; },
  runMonthly(user){ return {ok:false,error:'Coin awards are paused pending approved scoring and a server-owned ledger.'}; },
  redeem(user, perkId){ return {ok:false,error:'Redemption is paused; contact the relevant department through the authorized process.'}; }

};

/* ------------------------------------------------------------ views */
function renderRecognition(user){
  if(!RBAC.has(user,'credit.view')) return deniedPanel('credit.view');
  return pageHead('Foundation C-DIMS Coins & staff recognition','Recognition records require an approved and fair process.')
    + `<div class="card"><div class="card-b"><div class="alert warn" role="alert"><div><b>Recognition and redemptions paused</b><span class="small">Legacy scores, rankings and balances are unavailable pending fairness, privacy and ledger review. Documentation counts do not independently verify accuracy, timeliness, effectiveness or efficiency. Existing records are retained; this pause does not remove previous copies.</span></div></div></div></div>`;
}

function renderStaffEvaluation(user){
  if(!RBAC.has(user,'credit.manage') && !RBAC.has(user,'hr.view') && !RBAC.has(user,'report.executive')) return deniedPanel('credit.manage');
  return pageHead('Staff evaluation','Legacy indicators are not validated performance assessments.')
    + `<div class="card"><div class="card-b"><div class="alert warn" role="alert"><div><b>Evaluation unavailable</b><span class="small">Rankings and activity indicators are withheld pending a reviewed, fair and transparent process. Do not use unverified scores or sign-in activity for employment decisions. Previously delivered copies are not removed.</span></div></div></div></div>`;
}

/* ------------------------------------------------------------ actions */
Object.assign(ACTIONS, {
  'coins-run': () => {
    const r = CREDITS.runMonthly(AUTH.user);
    if(!r.ok) return toast('Not run', r.error, 'err');
    toast('Recognition closed', `${r.results.length} people scored for ${r.month}.`, 'ok');
    render();
  },
  'coins-redeem': d => {
    const r = CREDITS.redeem(AUTH.user, d.id);
    if(!r.ok) return toast('Not redeemed', r.error, 'err');
    toast('Reward requested', `${r.perk.name}  -  the ${titleCase(r.perk.owner)} department has been asked to release it.`, 'ok');
    render();
  }
});
