/* Requested foodbag policy reference. This is not a procurement, price,
   eligibility, stock, issuance or reconciliation workflow. Legacy stored
   records are retained unchanged and require authorised provenance review. */
const LOMAMO_FOOD_POLICY = {
  recipe(kind, weeklyBag){
    const core=[['Cabbage','1 cabbage'],['Tomatoes','5 tomatoes'],['Fruit (oranges or mangoes)','5 fruits'],
      ['Onions','5 onions'],['Cooking oil','250 ml'],['Rice','1 kg']];
    const bag1=[...core,['Green grams','1 kg'],['Irish potatoes','1 tin'],['Milk','4 packets of 400 ml'],['Boiled eggs','2 eggs'],['Omena','1 tin']];
    const bag2=[...core,['Beans','1 kg'],['Milk','4 packets of 500 ml'],['Boiled eggs','2 eggs']];
    if(kind==='BG1') return {household:bag1, hospital:[]};
    if(kind==='BG2') return {household:bag2, hospital:[]};
    if(kind==='SPECIAL') return {household:bag1.filter(x=>!['Milk','Boiled eggs'].includes(x[0])), hospital:[['Milk','4 packets of 400 ml'],['Boiled eggs','2 eggs']]};
    if(kind==='FAMILY' || kind==='COUPLE'){
      if(!['BG1','BG2'].includes(weeklyBag)) return null;
      return {household:[...(weeklyBag==='BG1'?bag1:bag2),['Additional milk','4 packets (packet size not specified)'],['Additional boiled eggs','2 eggs']],hospital:[]};
    }
    return null;
  },
  // Strict ISO weeks, calculated in UTC to avoid DST/year-boundary errors.
  monday(week){
    const m=/^(\d{4})-W(\d{2})$/.exec(String(week||''));
    if(!m) return null;
    const y=Number(m[1]), w=Number(m[2]);
    if(y<1000 || w<1 || w>53) return null;
    const jan4=new Date(Date.UTC(y,0,4));
    const d=new Date(jan4.getTime()-((jan4.getUTCDay()+6)%7)*86400000+(w-1)*7*86400000);
    const thursday=new Date(d.getTime()+3*86400000);
    return thursday.getUTCFullYear()===y ? d : null;
  },
  weeklyBag(anchorWeek, anchorBag, targetWeek){
    const a=this.monday(anchorWeek), t=this.monday(targetWeek);
    if(!a || !t || !['BG1','BG2'].includes(anchorBag)) return null;
    const weeks=(t.getTime()-a.getTime())/(7*86400000);
    if(!Number.isInteger(weeks)) return null;
    return Math.abs(weeks)%2===0 ? anchorBag : (anchorBag==='BG1'?'BG2':'BG1');
  }
};

const MONDAY_PROTOCOL_UI = {
  render(user){
    if(!user || (typeof RBAC !== 'undefined' && !RBAC.has(user,'procurement.view') && !RBAC.has(user,'finance.view') && !RBAC.has(user,'monday.meeting')))
      return deniedPanel('procurement.view');
    const list=(items)=>`<ul>${items.map(x=>`<li>${esc(x[0])}: ${esc(x[1])}</li>`).join('')}</ul>`;
    const b1=LOMAMO_FOOD_POLICY.recipe('BG1');
    const b2=LOMAMO_FOOD_POLICY.recipe('BG2');
    const special=LOMAMO_FOOD_POLICY.recipe('SPECIAL');
    return pageHead('Monday procurement — policy reference',
      'Requested foodbag contents and rules, pending implementation of a secure weekly planning and issuance workflow.')
      + `<div class="alert crit" role="alert"><div><b>Legacy calculator paused</b><span class="small">The old basket and price assumptions conflict with the requested policy. This screen is not an approved budget, an order, an issuance record or proof of available stock. Existing records remain preserved. Use the authorized manual process until planning and reconciliation are implemented and reviewed.</span></div></div>`
      + `<div class="grid g2">`
      + card('Bag 1',list(b1.household)) + card('Bag 2',list(b2.household))
      + card('Special bag · household portion',`<p>For a household with dependent children when its patient is admitted through the Foundation programme.</p>${list(special.household)}`)
      + card('Special bag · admitted patient portion',`${list(special.hospital)}<p>The hospital focal person records medical-only packs for admitted patients. Outpatients do not receive medical-only packs through the hospital department.</p>`)
      + card('Family bag','<p>When a parent and child are both enrolled: the selected weekly Bag 1 or Bag 2, plus 4 packets of milk and 2 boiled eggs. The additional milk packet size has not been specified.</p>')
      + card('Couple bag','<p>When both parents or partners are enrolled: the selected weekly Bag 1 or Bag 2, plus 4 packets of milk and 2 boiled eggs. The additional milk packet size has not been specified.</p>')
      + `</div>`
      + card('Weekly planning and audit still required',`<p>An administrator must set the initial week and Bag 1 or Bag 2; subsequent weeks alternate across calendar years. Procurement must record supplier-confirmed weekly prices. Caregivers record issuance, and the system must compare it with the approved plan and budget.</p><p>No initial week, prices, stock, eligibility or issuance are inferred here. Live patient figures, approvals, immutable weekly prices and reconciliation remain to be implemented.</p>`);
  }
};

// Disable stale links as well as the old controls. These client guards are
// not server authorization; other/older clients and the legacy storage API
// require a separately governed migration and server-side command policy.
if(typeof ACTIONS!=='undefined'){
  for(const action of ['foodprotocol-save','foodprotocol-price-save','foodprotocol-close','foodprotocol-reopen','foodprotocol-prices','foodprotocol-print']){
    ACTIONS[action]=()=>toast('Legacy planning paused','The legacy basket and pricing do not match the requested policy. No planning data was changed.','warn');
  }
}
