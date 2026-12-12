/* ============================================================
   insight6.js - what the records say about themselves

   Two things live here because they answer the same question: is
   what we hold good enough to act on?

     1. The data-quality engine. Every finding is computed live from
        the record it refers to - nothing is a stored opinion. A
        finding is either BLOCKING, WARNING or ADVISORY. These are
        review priorities, not an enforced export gate. Device-only
        waivers are local; hosted waivers are suspended until scoped,
        server-owned decisions are available. Existing records remain
        retained on the server.

     2. The visit-order learner. It reads the field days the team has
        actually entered and learns the sequence in which each
        caregiver moves between service areas. From that, and from
        what is due, it proposes the next patient to see. It never
        schedules anything by itself: a proposal becomes a calendar
        entry only when a person presses the button, and the reason
        travels with it.
   ============================================================ */

/* =====================================================================
   1. DATA QUALITY
   ===================================================================== */
const DQ6 = {
  WAIVER_DAYS: 90,

  LEVELS: {
    block:{ label:'Blocking', cls:'b-crit', rank:0,
      meaning:'Must be reviewed and corrected in the record. This scanner does not itself block exports or certify reports.' },
    warn:{ label:'Warning',  cls:'b-warn', rank:1,
      meaning:'Should be corrected. It may be waived for a stated period with a written reason.' },
    info:{ label:'Advisory', cls:'b-neutral', rank:2,
      meaning:'Worth a look. It may be waived for a stated period with a written reason.' }
  },

  ensure(){ DB.db.dqIssues = DB.db.dqIssues || []; return DB.db.dqIssues; },
  // Hosted waivers are suspended until server-owned scoped decisions exist.
  // Do not treat device-only override as authority to make clinical decisions.
  hosted(){ return typeof location!=='undefined' && /^https?:$/.test(String(location.protocol||'')); },

  /* Every finding carries a key built from the rule and the record it
     concerns, so a waiver survives the next scan. */
  scan(user){
    const out = [];
    const push = (level, rule, text, entity, entityId, extra={}) =>
      out.push({ key:rule+':'+entityId, level, rule, text, entity, entityId, ...extra });
    const ps = (typeof repo!=='undefined' && repo.patientList) ? repo.patientList(user) : [];
    const cccSeen = {}, natSeen = {};

    /* A finding is a sentence, and a sentence is a surface. The CareLink code
       was being interpolated into that sentence for every record the account
       may merely list, so the data-quality screen named twenty-five people to
       an account that could open none of them - and a detector that matched
       patient *names* could not see it, because the identifier was in prose.
       Leak 20. A reader who may open the record still reads the code; a reader
       who may not still gets the count, which is the part reconciliation
       needs, and is told plainly why the identity is absent. */
    const mayId = p => (typeof donorMayNamePatient==='function') && donorMayNamePatient(user, p);
    const label = p => mayId(p) ? p.code : 'A record you cannot open';

    ps.forEach(p=>{
      if(!p.intake) push('block','intake-missing',`${label(p)} has no assessment intake date`,'patient',p.id);
      if(p.intake && p.discharge && new Date(p.discharge) < new Date(p.intake))
        push('block','dates-inverted',`${label(p)} is discharged before the intake date`,'patient',p.id);
      if(!p.caregiverId) push('warn','no-caregiver',`${label(p)} has no caregiver assigned`,'patient',p.id);
      if(!p.phone) push('warn','no-contact',`${label(p)} has no contact number`,'patient',p.id);
      // Configured milestones are not a patient-specific duration decision or
      // a clinical ceiling. Do not flag a valid stay merely for exceeding a
      // milestone; individual MCM-confirmed durations remain unimplemented.
      if(p.docsVerified!==true) push('info','docs-unverified',`${label(p)} has no recorded source-document verification attestation`,'patient',p.id);
      const ccc = String(p.ccc||'').trim();
      /* A CCC number identifies as surely as a name, so the duplicate rule
         reports the collision to an unentitled reader without printing the
         number itself. */
      if(ccc){ if(cccSeen[ccc]) push('block','duplicate-ccc', mayId(p)
                 ? `CCC number ${ccc} is held by ${cccSeen[ccc].code} and ${p.code} - PMI review required`
                 : `A CCC number is held by more than one record - PMI review required`,'patient',p.id);
               else cccSeen[ccc] = p; }
      const nat = (typeof nationalIdClean==='function') ? nationalIdClean(p.nationalId) : String(p.nationalId||'');
      if(nat){ if(natSeen[nat]) push('block','duplicate-national-id', mayId(p)
                 ? `National ID on ${natSeen[nat].code} and ${p.code} match - PMI review required, never an automatic merge`
                 : `A national ID appears on more than one record - PMI review required, never an automatic merge`,'patient',p.id);
               else natSeen[nat] = p; }
    });

    const inScope = new Set(ps.map(p=>p.id));
    const pMap = new Map(ps.map(p=>[p.id, p]));
    (DB.db.requests||[]).filter(r=>inScope.has(r.patientId))
      .forEach(r=>{ if(['completed','reconciled'].includes(r.status) && !r.clinicalReport)
        push('warn','request-no-report',`${r.no||r.id} is closed without a clinical report`,'request',r.id); });

    (DB.db.visits||[]).forEach(v=>{
      const p = pMap.get(v.patientId);
      if(!p) return;
      if(p.discharge && v.date && new Date(v.date) > new Date(p.discharge))
        push('warn','visit-after-discharge',`A visit to ${label(p)} is dated after discharge`,'visit',v.id);
    });

    /* Financial findings only for roles entitled to see financial records,
       and only within the county they may inspect. */
    if(RBAC.has(user,'finance.view') || RBAC.has(user,'audit.view')){
      const role = (typeof roleObj==='function' ? roleObj(user.roleId) : null) || { scope:{} };
      const global = (role.scope||{}).geo === 'global' || (role.scope||{}).crossCounty;
      (DB.db.transactions||[]).filter(t=>global || t.countyId===user.countyId)
        .forEach(t=>{ if(t.receipt!==true) push('warn','receipt-missing',`${t.no||t.id} has no recorded receipt attestation; supporting evidence requires independent review`,'transaction',t.id); });
    }

    /* Condition-specific completeness rules live in dq6_rules.js so they can be
       read, tested and extended without touching the scanner. They are added
       here rather than in a second page: one list of findings is the only way a
       waiver, an export and a count can be guaranteed to agree. */
    if(typeof DQ_RULES!=='undefined'){
      for(const f of DQ_RULES.scan(user)){
        out.push({ ...f, crossCondition: f.condition || '' });
      }
    }
    out.push(...this.crossAccountFindings(user));
    const rank = l => this.LEVELS[l].rank;
    return out.sort((a,b)=>rank(a.level)-rank(b.level) || a.text.localeCompare(b.text));
  },

  /* Compare only explicit links / unambiguous same-day observations.
     Findings require review; no source is changed or treated as the truth. */
  crossAccountFindings(user){
    if(!RBAC.has(user,'dq.manage')&&!RBAC.has(user,'audit.view'))return [];
    const patients=new Map(repo.patientList(user).map(p=>[p.id,p]));
    const out=[],emit=(category,rule,record,other,actor,counterparty,detail,level='warn')=>{
      out.push({key:rule+':'+record.id+':'+other.id,category,rule,entity:'patient',entityId:record.patientId,level,
        accounts:[actor,counterparty].filter(Boolean),text:detail,sourceIds:[record.id,other.id]});
    };
    if(RBAC.has(user,'patient.view.clinical')&&RBAC.has(user,'form.view')){
      const visits=new Map();
      for(const v of DB.db.visits||[]){if(!patients.has(v.patientId))continue;const key=v.patientId+':'+String(v.date||'').slice(0,10);const list=visits.get(key)||[];list.push(v);visits.set(key,list);}
      const forms=(DB.db.formRecords||[]).filter(f=>f.kind==='home_visit'&&f.status==='verified'&&patients.has(f.patientId));
      const groups=new Map();for(const f of forms){const key=f.patientId+':'+String(f.data?.visitDate||f.visitDate||'').slice(0,10);const list=groups.get(key)||[];list.push(f);groups.set(key,list);}
      for(const [key,records] of groups){const rows=visits.get(key)||[];if(records.length!==1||rows.length!==1||key.endsWith(':'))continue;
        const f=records[0],v=rows[0],actor=v.by||v.enteredBy||v.caregiverId;
        const a=Number(f.data?.weightKg),b=Number(v.weightKg);
        if(actor&&f.enteredBy&&actor!==f.enteredBy&&a>0&&b>0&&Math.abs(a-b)>0.05)
          emit('Clinical observations','cross-account-weight',f,v,f.enteredBy,actor,'One verified home sheet and one visit on the same date record different weights. Check measurement time, units and original sources; neither is automatically preferred.');
      }
    }
    if(RBAC.has(user,'finance.view')){
      const requests=new Map((DB.db.requests||[]).filter(r=>patients.has(r.patientId)).map(r=>[r.id,r]));
      const role=roleObj(user.roleId)||{},global=role.scope?.geo==='global'||role.scope?.crossCounty;
      for(const t of DB.db.transactions||[]){const r=requests.get(t.requestId);if(!r||(!global&&t.countyId!==user.countyId)||!patients.has(t.patientId))continue;
        if(t.enteredBy&&r.requestedBy&&t.enteredBy!==r.requestedBy&&t.patientId!==r.patientId)
          emit('Hospital / finance linkage','cross-account-patient-link',t,r,t.enteredBy,r.requestedBy,'The expense patient differs from its explicitly linked hospital request. Review the source linkage.','block');
        if(t.status==='reconciled'&&t.reviewedBy&&t.reviewedBy===t.enteredBy)
          emit('Independent financial review','cross-account-self-review',t,r,t.enteredBy,t.reviewedBy,'A reconciled expense names the same entering and reviewing account. Confirm the required independent review.');
        if(['closed','reconciled'].includes(r.status)&&!t.reviewedBy&&['paid','reconciled'].includes(t.status))
          emit('Hospital / finance handover','cross-account-review-gap',t,r,t.enteredBy,r.requestedBy,'A closed or reconciled hospital request has a linked paid expense without a recorded financial reviewer.');
      }
    }
    return out;
  },

  waiverFor(key){
    if(this.hosted()) return null;
    const w = this.ensure().find(x=>x.key===key && x.status==='waived');
    if(!w) return null;
    return (w.until && new Date(w.until) < new Date()) ? null : w;
  },

  open(user){
    const issues = this.scan(user);
    return issues.map(i=>({ ...i, waiver:this.waiverFor(i.key) })).filter(i=>!i.waiver);
  },

  counts(list){
    const c = { block:0, warn:0, info:0 };
    list.forEach(i=>{ c[i.level] = (c[i.level]||0)+1; });
    return c;
  },

  waive(user, key, reason, days){
    if(this.hosted()) return {ok:false,error:'Shared-system waivers are unavailable until server-authorized, scoped decisions are implemented. Existing records remain retained.'};
    if(!RBAC.has(user,'dq.manage')) return { ok:false, error:'Your role may read data-quality findings but not waive them (dq.manage is required).' };
    const text = String(reason||'').trim();
    if(text.length < 12) return { ok:false, error:'Give a reason of at least twelve characters. A waiver without a reason is not a decision.' };
    const issue = this.scan(user).find(i=>i.key===key);
    if(!issue) return { ok:false, error:'That finding no longer exists, so there is nothing to waive.' };
    if(issue.level==='block') return { ok:false, error:'Blocking findings are corrected in the record, not waived.' };
    const span = Math.max(1, Math.min(365, +(days||this.WAIVER_DAYS)));
    const until = new Date(Date.now() + span*86400000).toISOString().slice(0,10);
    this.ensure().unshift({ id:uid('dq'), key, rule:issue.rule, level:issue.level, entity:issue.entity,
      entityId:issue.entityId, text:issue.text, reason:text, by:user.id, at:new Date().toISOString(),
      until, status:'waived' });
    AUDIT.append({ actor:user.id, action:'dataquality.waived', entity:issue.entity, entityId:issue.entityId,
      detail:`${issue.text} · until ${until} · ${text.slice(0,120)}` });
    DB.save();
    return { ok:true, until };
  },

  reopen(user, id){
    if(this.hosted()) return {ok:false,error:'Shared-system waivers are unavailable until server-authorized, scoped decisions are implemented. Existing records remain retained.'};
    if(!RBAC.has(user,'dq.manage')) return { ok:false, error:'Your role may not reopen a finding.' };
    const w = this.ensure().find(x=>x.id===id);
    if(!w) return { ok:false, error:'That waiver no longer exists.' };
    w.status = 'reopened'; w.reopenedBy = user.id; w.reopenedAt = new Date().toISOString();
    AUDIT.append({ actor:user.id, action:'dataquality.reopened', entity:w.entity, entityId:w.entityId,
      detail:`${w.text} · waiver withdrawn` });
    DB.save();
    return { ok:true };
  },

  csv(user){
    const rows = [['Level','Finding','Rule','Record','Waived until','Reason','Category','Accounts','Source record IDs']];
    this.open(user).forEach(i=>rows.push([this.LEVELS[i.level].label, i.text, i.rule, i.entityId, '', '',i.category||'',(i.accounts||[]).join(' / '),(i.sourceIds||[]).join(' / ')]));
    if(!this.hosted()) this.ensure().filter(w=>w.status==='waived').forEach(w=>rows.push(['Waived', w.text, w.rule, w.entityId, w.until, w.reason,'','','']));
    return rows.map(r=>r.map(c=>`"${String(c==null?'':c).replace(/"/g,'""')}"`).join(',')).join('\n');
  }
};

function renderDataQuality(user){
  if(!RBAC.has(user,'patient.list')) return deniedPanel('patient.list');
  const params = APPX.params||{};
  const tab = params.tab || 'all';
  const rule = params.rule || '';
  const page = Math.max(1, +params.page || 1), per = 40;

  const all = DQ6.scan(user);
  const cross=all.filter(i=>i.accounts);
  const c = DQ6.counts(all);
  const waived = DQ6.hosted()?[]:DQ6.ensure().filter(w=>w.status==='waived');
  const active = waived.filter(w=>!w.until || new Date(w.until) >= new Date());
  const waiverBy = new Map(waived.filter(w=>!w.until || new Date(w.until) >= new Date()).map(w=>[w.key, w]));
  const open = all.filter(i=>!waiverBy.has(i.key));

  const byTab = tab==='all' ? open : open.filter(i=>i.level===tab);
  const ruleCount = new Map();
  byTab.forEach(i=>ruleCount.set(i.rule, (ruleCount.get(i.rule)||0)+1));
  const rows = rule ? byTab.filter(i=>i.rule===rule) : byTab;
  const pages = Math.max(1, Math.ceil(rows.length/per));
  const slice = rows.slice((page-1)*per, page*per);
  const canWaive = !DQ6.hosted() && RBAC.has(user,'dq.manage');
  const tabBtn = (id,label,count)=>`<button class="btn btn-sm ${tab===id?'btn-primary':'btn-ghost'}" data-act="dq-tab" data-tab="${id}">${label}${count!==undefined?` <b>${num(count)}</b>`:''}</button>`;
  const ruleBtn = r => `<button class="btn btn-xs ${rule===r?'btn-primary':'btn-ghost'}" data-act="dq-rule" data-rule="${esc(r)}">${esc(ruleLabel(r))}</button>`;

  return pageHead('Data quality',
    'Findings are computed from the records currently available to this account. Review and correct the source; the scan does not certify completeness or prevent export.',
    `<button class="btn btn-sm btn-ghost" data-act="dq-export">${ic('download',15)} Export CSV</button>`)
  + ((RBAC.has(user,'dq.manage')||RBAC.has(user,'audit.view'))?'<div class="note">Cross-account checks compare available authorised evidence only. No finding does not establish agreement where source links, independent accounts or comparable observations are missing.</div>':'')
  + (cross.length?card('Cross-account reconciliation · review required',
      '<p class="small">Checks compare relevant source categories, not staff performance. Only authorised records are compared. A discrepancy is a review prompt, not proof of error or misconduct. Multiple same-day observations are not assumed equivalent.</p>'+table([
        {label:'Category',render:i=>esc(i.category)},
        {label:'Accounts involved',render:i=>[...new Set(i.accounts)].map(id=>esc(userName(id))).join(' / ')},
        {label:'Source records',render:i=>i.sourceIds.map(esc).join(' / ')},
        {label:'Discrepancy',render:i=>esc(i.text)}],cross)):'')
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Blocking', num(c.block), 'Must be corrected in the record', c.block?'crit':'ok','alert')}
      ${kpi('Warnings', num(c.warn), DQ6.hosted()?'Review source records':'Local waiver may be recorded', c.warn?'warn':'ok','alert')}
      ${kpi('Advisory', num(c.info), 'For review', '', 'info')}
      ${kpi('Active waivers', DQ6.hosted()?'Unavailable':num(active.length), DQ6.hosted()?'Retained records are not shown or applied':'Device-only decisions', '', 'file')}
    </div>`
  + `<div class="note">${ic('info',15)}<span><b>Blocking</b> indicates an important finding needing correction; this scan does not enforce a report or export block. Receipt checkboxes are attestations, not stored or verified evidence. ${DQ6.hosted()?'Shared-system waivers are temporarily unavailable while secure, scoped server decisions are developed. Existing waiver records are retained but not shown or applied.':'Device-only waivers are local and are not shared-system decisions.'}</span></div>`
  + `<div class="row" style="gap:8px;margin:16px 0;flex-wrap:wrap">
      ${tabBtn('all','All findings', open.length)}${tabBtn('block','Blocking', c.block)}${tabBtn('warn','Warnings', c.warn)}${tabBtn('info','Advisory', c.info)}
    </div>`
  + (typeof DQ_RULES!=='undefined' ? card('Completeness rules and their basis',
      `<p class="small muted">Every finding above names the rule that produced it. These are the rules, in full, so a person can dispute a rule rather than only a verdict.</p>`
      + table([
        { label:'Rule', render:r=>`<span class="mono xs">${esc(r.rule)}</span>` },
        { label:'Field', render:r=>`<b class="small">${esc(r.label)}</b>` },
        { label:'Applies to', render:r=>`<span class="small">${esc(r.applies)}</span>` },
        { label:'Why it is required', render:r=>`<span class="xs">${esc(r.why)}</span>` }
      ], DQ_RULES.catalogue()),
      { sub:(typeof DQ_RULES!=='undefined'?DQ_RULES.checkedSentence(user):'')+' A gap is a finding on the record; it is not a score of the person who holds it.' }) : '')
  + card('What is being found', table([
      { label:'Finding type', render:r=>ruleBtn(r.rule)+(rule===r.rule?' <span class="badge b-neutral nodot">filtering</span>':'') },
      { label:'Level', render:r=>badge(DQ6.LEVELS[r.level].label, DQ6.LEVELS[r.level].cls, false) },
      { label:'Records', cls:'num', render:r=>num(ruleCount.get(r.rule)) }
    ], [...ruleCount.entries()].sort((a,b)=>b[1]-a[1]).map(([r,n])=>({ rule:r, level:(byTab.find(i=>i.rule===r)||{}).level||'warn', n })),
      { compact:true, empty:emptyState('Nothing outstanding','No finding matches this filter. That is a statement about the records, not a blank page.','check') }))
  + (rule? `<div class="row" style="gap:8px;margin:12px 0">${ruleBtn('')}<span class="xs muted">Filtered to ${esc(ruleLabel(rule))} · ${num(rows.length)} record(s)</span></div>` : '')
  + card(`${num(rows.length)} finding${rows.length===1?'':'s'}${pages>1?` · page ${page} of ${pages}`:''}`, table([
      { label:'Level', w:'110px', render:i=>badge(DQ6.LEVELS[i.level].label, DQ6.LEVELS[i.level].cls, false) },
      { label:'Finding', render:i=>`${esc(i.text)}<span class="sm xs muted"> · ${esc(ruleLabel(i.rule))}</span>` },
      { label:'Record', render:i=>i.entity==='patient'
          ? `<button class="btn btn-xs btn-ghost" data-act="dq-open" data-id="${i.entityId}">Open record</button>`
          : `<span class="xs muted">${esc(i.entity)}</span>` },
      /* W10 — attribution. The account named by the record, and why that
         account, so a reader can check the reasoning instead of taking a name
         on trust. This is a data-quality owner, not a performance score. */
      { label:'Should have captured it', render:i=>{
          if(!i.owner && !i.ownerBasis) return '<span class="xs muted">—</span>';
          const who = i.owner ? esc(String(userName(i.owner)||i.owner).replace(/^Demo - /,'')) : '<span class="xs muted">unattributed</span>';
          return `<div class="small">${who}</div><div class="xs muted">${esc(i.ownerBasis||'')}</div>`;
        } },
      { label:'Rule & basis', render:i=>`<div class="xs mono">${esc(i.rule)}</div>
          ${i.why?`<div class="xs muted">${esc(i.why)}</div>`:''}` },
      { label:'Decision', render:i=>{
          if(i.level==='block') return `<span class="xs muted">Correct the record</span>`;
          return canWaive ? `<button class="btn btn-xs btn-ghost" data-act="dq-waive-form" data-key="${esc(i.key)}">Waive…</button>` : `<span class="xs muted">${DQ6.hosted()?'Waivers unavailable':'dq.manage required'}</span>`;
        } }
    ], slice, { empty:emptyState('Nothing outstanding','No finding matches this filter. That is a statement about the records, not a blank page.','check') })
    + (pages>1? `<div class="pager">${Array.from({length:Math.min(pages,10)},(_,i)=>`<button class="pg ${page===i+1?'on':''}" data-act="dq-page" data-p="${i+1}">${i+1}</button>`).join('')}<span class="xs muted">${num(rows.length)} findings</span></div>`:''))
  + (waived.length ? card('Waiver register', table([
      { label:'Finding', render:w=>esc(w.text) },
      { label:'Reason', render:w=>`<span class="xs">${esc(w.reason)}</span>` },
      { label:'Until', render:w=>`<span class="mono xs">${esc(w.until)}</span>${w.status==='reopened'?' <span class="badge b-neutral nodot">withdrawn</span>':(w.until && new Date(w.until)<new Date()?' <span class="badge b-warn nodot">expired</span>':'')}` },
      { label:'', render:w=>canWaive && w.status==='waived' ? `<button class="btn btn-xs btn-ghost" data-act="dq-reopen" data-id="${w.id}">Withdraw</button>` : '' }
    ], waived.slice(0,40))) : '');
}

/* Plain-language names for the rules, so a finding reads as a sentence a
   department head can act on rather than as a code. */
function ruleLabel(rule){
  return ({
    'intake-missing':'Missing assessment date',
    'dates-inverted':'Discharge before intake',
    'no-caregiver':'No caregiver assigned',
    'no-contact':'No contact number',
    'duration-unlisted':'Legacy duration finding',
    'duration-outlier':'Legacy duration finding',
    'docs-unverified':'Source-document attestation not recorded',
    'duplicate-ccc':'Duplicate CCC number',
    'duplicate-national-id':'Duplicate national ID',
    'request-no-report':'Service closed without a report',
    'visit-after-discharge':'Visit after discharge',
    'receipt-missing':'Receipt attestation not recorded',
    'core-area':'No ministry area',
    'core-caregiver':'No caregiver assigned',
    'core-sex':'Sex not recorded',
    'core-enrolment-date':'No enrolment date',
    'cond-hiv-status':'Missing HIV status (infectious case)',
    'cond-tb-screen':'Missing TB screen (infectious case)',
    'cond-cancer-type':'Missing cancer type (oncology case)',
    'cond-weight':'Missing weight (nutrition case)',
    'cond-muac':'Missing MUAC (nutrition case)',
    'cond-adherence':'Adherence not recorded (chronic case)'
  })[rule] || rule;
}

/* =====================================================================
   2. VISIT-ORDER LEARNER
   ---------------------------------------------------------------------
   The order in which visits are recorded on a field day is the only
   evidence the system has of the route a caregiver walked. It is
   inferred, and it says so. Once a caregiver's days are entered, the
   learner can answer: "given where you finished, who is next?".
   ===================================================================== */
const PLAN6 = {
  LOOKBACK_DAYS: 70,

  visits(user){
    const since = Date.now() - this.LOOKBACK_DAYS*86400000;
    return (DB.db.visits||[]).map((v,i)=>({ ...v, _seq:i }))
      .filter(v=>user && v.caregiverId===user.id && v.date && new Date(v.date).getTime() >= since)
      .sort((a,b)=> a.date===b.date ? a._seq-b._seq : (a.date<b.date?-1:1));
  },

  /* One entry per field day, in recorded order. */
  fieldDays(user){
    const byDate = {};
    this.visits(user).forEach(v=>{ (byDate[v.date] = byDate[v.date]||[]).push(v); });
    /* One index for the whole sweep.

       This looked the patient up with Array.find inside the per-visit map, so the
       cost was visits x patients: on the synthetic estate that is 48,785 x 4,000
       comparisons, and the planner took 2,627 ms to draw a page whose neighbour
       takes 200. It is the shape of fault that never shows on a 40-record demo and
       is felt every single time on a real register.

       A Map built once is the same answer, in the same order, for one pass. */
    const byId = new Map();
    (DB.db.patients||[]).forEach(x => { if(x && x.id) byId.set(x.id, x); });
    return Object.keys(byDate).sort().map(date=>{
      const stops = byDate[date].map(v=>{
        const p = byId.get(v.patientId) || {};
        return { patientId:v.patientId, code:p.code||' - ', areaId:p.areaId||v.areaId||null,
          area:(typeof areaName==='function'&&p.areaId)?areaName(p.areaId):'Unknown area', outcome:v.outcome||'seen' };
      });
      return { date, stops, seen:stops.filter(s=>s.outcome==='seen').length,
        notFound:stops.filter(s=>s.outcome==='not_found').length };
    });
  },

  patterns(user){
    const days = this.fieldDays(user);
    const transitions = new Map();
    days.forEach(d=>{
      for(let i=1;i<d.stops.length;i++){
        const a = d.stops[i-1].area, b = d.stops[i].area;
        if(!a || !b) continue;
        const k = a+'|'+b;
        transitions.set(k, (transitions.get(k)||0)+1);
      }
    });
    const lastArea = days.length ? (days[days.length-1].stops.slice(-1)[0]||{}).area : null;
    const nextFromLast = [...transitions.entries()]
      .filter(([k])=>lastArea && k.split('|')[0]===lastArea)
      .map(([k,n])=>({ to:k.split('|')[1], n })).sort((a,b)=>b.n-a.n);
    const totalStops = days.reduce((n,d)=>n+d.stops.length,0);
    return { days, lastArea, transitions:[...transitions.entries()].map(([k,n])=>({ from:k.split('|')[0], to:k.split('|')[1], n }))
      .sort((a,b)=>b.n-a.n), nextFromLast, totalStops,
      avgStops: days.length ? +(totalStops/days.length).toFixed(1) : 0 };
  },

  due(user){
    if(typeof SCHED==='undefined') return [];
    return repo.patientList(user)
      .filter(p=>CARE_STATUS.inCare(p.status))
      .map(p=>({ p, due:SCHED.nextDue(p) }));
  },

  /* The suggestion is a ranking with its reasons attached. Nothing here
     changes a record; the caller decides. */
  MIN_FIELD_DAYS: 3,

  suggest(user, limit=3){
    const pat = this.patterns(user);
    /* Below three field days there is no pattern to learn from, so the
       honest answer is that no order is proposed yet. */
    if(pat.days.length < this.MIN_FIELD_DAYS)
      return { list:[], basis:{ fieldDays:pat.days.length, stops:pat.totalStops,
        avgStops:pat.avgStops, lastArea:pat.lastArea, needsMore:this.MIN_FIELD_DAYS-pat.days.length }, patterns:pat };
    const today = String(todayISO()).slice(0,10);
    const already = new Set((DB.db.calendarEvents||[]).filter(e=>String(e.at||'').slice(0,10)===today && e.kind==='planned_visit').map(e=>e.patientId));
    const seenToday = new Set(this.fieldDays(user).filter(d=>d.date===today).flatMap(d=>d.stops.map(s=>s.patientId)));
    const weights = Object.fromEntries(pat.nextFromLast.map(x=>[x.to, x.n]));
    const ranked = this.due(user).filter(x=>!seenToday.has(x.p.id)).map(x=>{
      const reasons = [];
      let score = 0;
      const area = (typeof areaName==='function')?areaName(x.p.areaId):'';
      if(x.due.overdue > 0){ score += 2 + Math.min(3, x.due.overdue/7); reasons.push(`${x.due.overdue} day(s) overdue`); }
      else if(x.due.days <= 0){ score += 1.5; reasons.push('Due today'); }
      if(weights[area]){ score += Math.min(3, weights[area]); reasons.push(`Recorded next after ${pat.lastArea} on ${weights[area]} field day(s)`); }
      if(x.due.drivers && x.due.drivers.length) reasons.push(x.due.drivers[0]);
      if(already.has(x.p.id)) reasons.push('Already on today\'s plan');
      return { ...x, area, score:+score.toFixed(1), reasons, onPlan:already.has(x.p.id) };
    }).sort((a,b)=>b.score-a.score);
    return { list:ranked.filter(x=>x.score>0).slice(0,limit), basis:{ fieldDays:pat.days.length, stops:pat.totalStops,
      avgStops:pat.avgStops, lastArea:pat.lastArea }, patterns:pat };
  },

  week(user){
    const today = new Date();
    const dow = (today.getDay()+6)%7; /* 0 = Monday */
    const monday = new Date(today.getTime()-dow*86400000);
    const days = this.fieldDays(user);
    /* due() once, not once per day.

       It sat inside the seven-day loop, so the register was re-scoped and every
       patient's due date recomputed seven times to answer seven questions about
       the same set. Zero of those seven answers feed the next one. */
    const due = this.due(user);
    const downTo = due.map(x => ({ x, iso: new Date(x.due.due).toISOString().slice(0,10) }));
    const out = [];
    for(let i=0;i<7;i++){
      const dt = new Date(monday.getTime()+i*86400000);
      const iso = dt.toISOString().slice(0,10);
      const visited = days.filter(d=>d.date===iso);
      const visitedIds = new Set(visited.flatMap(d=>d.stops.map(s=>s.patientId)));
      const dueNow = downTo.filter(e=>e.iso <= iso).map(e=>e.x);
      const missed = dueNow.filter(x=>!visitedIds.has(x.p.id));
      out.push({ date:iso, weekday:dt.toLocaleDateString('en-GB',{weekday:'short'}), visited:visitedIds.size,
        stops:visited.reduce((n,d)=>n+d.stops.length,0), due:dueNow.length,
        missed: dt.getTime() <= today.getTime() ? missed.length : 0,
        entries: visited.map(d=>({...d, patients:d.stops.map(s=>s.code).join(', ')})) });
    }
    return out;
  },

  add(user, patientId, date){
    if(!(RBAC.has(user,'visit.create')||RBAC.has(user,'pdca.create')))
      return { ok:false, error:'Your role does not schedule field visits.' };
    const p = (DB.db.patients||[]).find(x=>x.id===patientId);
    if(!p) return { ok:false, error:'That patient is not in the register.' };
    /* Two independent questions, both asked, in this order.
       First the scope gate (Leak 38): the capability gate above asks whether the
       account may schedule visits; it never asked which patients. Any id in the
       register was accepted, and the caller is told the patient's code in the
       confirmation - so an account could enumerate the whole register a code at a
       time, and put a patient from another ministry area on its own plan.
       Then whether the patient is under active care, via the single definition
       CARE_STATUS.inCare - main's fix, which replaced a hard-coded status list
       that had drifted away from the one every other surface uses. Keeping both
       is the only correct merge: they guard different things, and dropping
       either would reopen what the other closed. */
    if(!donorMayNamePatient(user, p)){
      AUDIT.deny(user, 'visitplan.add', { patientId:p.id }, 'patient outside scope');
      return { ok:false, error:'That patient is outside the area you are responsible for.' };
    }
    if(!CARE_STATUS.inCare(p.status))
      return { ok:false, error:`${p.code} is ${String(p.status).replace(/_/g,' ')}; the planner only proposes patients under active care.` };
    const at = String(date || todayISO()).slice(0,10);
    DB.db.calendarEvents = DB.db.calendarEvents||[];
    const dupe = DB.db.calendarEvents.find(e=>e.kind==='planned_visit' && e.patientId===patientId
      && String(e.at||'').slice(0,10)===at && e.visibleTo && e.visibleTo.includes(user.id));
    if(dupe) return { ok:false, error:'That patient is already on your plan for this day.' };
    const sug = this.suggest(user, 50).list.find(s=>s.p.id===patientId);
    DB.db.calendarEvents.push({ id:uid('ev'), at, kind:'planned_visit',
      title:`${p.code} · ${typeof areaName==='function'?areaName(p.areaId):''}`,
      detail:`Suggested by the visit-order learner${sug?': '+sug.reasons.join(' · '):''}`,
      countyId:p.countyId, visibleTo:[user.id], patientId:p.id, createdBy:user.id,
      createdAt:new Date().toISOString(), source:'visit-order-learner' });
    AUDIT.append({ actor:user.id, action:'visitplan.suggested_added', entity:'patient', entityId:p.id,
      detail:`Placed on the plan for ${at}${sug?` · ${sug.reasons.join('; ')}`:''}` });
    DB.save();
    return { ok:true, patient:p, at };
  }
};

function renderVisitPlanner(user){
  if(!(RBAC.has(user,'visit.create')||RBAC.has(user,'pdca.create'))) return deniedPanel('visit.create');
  /* The learner is only asked for a proposal once it has enough field days.
     Asking it earlier would produce a plausible-looking guess, and a guess
     dressed as a suggestion is exactly what this page must not do. */
  const patterns = PLAN6.patterns(user);
  const learned = patterns.days.length >= 3;
  const sug = learned ? PLAN6.suggest(user, 4) : { list:[], basis:{ fieldDays:patterns.days.length,
    stops:patterns.totalStops, avgStops:patterns.avgStops, lastArea:patterns.lastArea } };
  const { list, basis } = sug;
  const week = PLAN6.week(user);
  const today = String(todayISO()).slice(0,10);
  const doneToday = week.find(d=>d.date===today) || { visited:0, stops:0, missed:0 };

  return pageHead('Visit planner',
    'Built from the field days you have actually entered. The learner reads the order in which visits were recorded, learns how you move between service areas, and proposes the next patient; you decide.',
    `<button class="btn btn-sm btn-ghost" data-act="plan-open" data-view="schedule">${ic('route',15)} Weekly proposal</button>`)
  + `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Field days learned', num(basis.fieldDays), `Last ${PLAN6.LOOKBACK_DAYS} days`, learned?'ok':'','calendar')}
      ${kpi('Stops in that record', num(basis.stops), `${basis.avgStops} per field day`, '', 'route')}
      ${kpi('Seen today', num(doneToday.visited), `${doneToday.stops} visit(s) recorded`, doneToday.visited?'ok':'','check')}
      ${kpi('Due and not visited', num(doneToday.missed), 'Earlier this week', doneToday.missed?'warn':'ok','alert')}
    </div>`
  + (learned
      ? card('Suggested next', `<div class="ob-lead">${ic('sparkles',16)} Ranked from ${basis.fieldDays} field days. ${basis.lastArea?`Your last recorded area was <b>${esc(basis.lastArea)}</b>.`:'No area pattern recorded yet.'}</div>`
        + table([
          { label:'Patient', render:x=>`<div class="cellname">${esc(x.p.name)}<span class="sm">${esc(x.p.code)} · ${esc(x.area)}</span></div>` },
          { label:'Due', render:x=>x.due.overdue>0 ? badge(`${x.due.overdue} d overdue`,'b-crit',false) : badge(x.due.days<=0?'Due today':`In ${x.due.days} d`,'b-neutral',false) },
          { label:'Why this patient', render:x=>`<span class="xs">${x.reasons.map(esc).join(' · ')}</span>` },
          { label:'', render:x=>x.onPlan?`<span class="xs muted">On today's plan</span>`
              :`<button class="btn btn-xs btn-primary" data-act="plan-add" data-id="${x.p.id}">Add to today</button>` }
        ], list, { empty:emptyState('No proposal today','Everything in your scope is either not yet due or already seen today. Set a frequency or record a field day, and the learner has more to work with.','check') }))
      : card('Learning, not guessing', emptyState('Not enough field days yet',
          'The learner needs at least three entered field days before it will propose an order. Record visits as you walk them and the sequence becomes evidence.',
          'sparkles', `<button class="btn btn-sm btn-primary" data-act="plan-open" data-view="visits">${ic('plus',15)} Record a visit</button>`)))

  + card('This week', table([
      { label:'Day', render:d=>`<b>${esc(d.weekday)}</b> <span class="xs muted">${esc(d.date)}</span>` },
      { label:'Visited', cls:'num', render:d=>num(d.visited) },
      { label:'Visits', cls:'num', render:d=>num(d.stops) },
      { label:'Due by then', cls:'num', render:d=>num(d.due) },
      { label:'Missed', render:d=>d.missed? badge(`${d.missed} not visited`,'b-warn',false):'<span class="xs muted"> - </span>' },
      { label:'Recorded', render:d=>`<span class="xs muted">${esc(d.entries.map(e=>e.patients).join(' · ').slice(0,70) || ' - ')}</span>` }
    ], week, { compact:true }))

  + (patterns.transitions.length ? card('Learned movement between areas', table([
      { label:'From', render:t=>esc(t.from) },
      { label:'To', render:t=>esc(t.to) },
      { label:'Field days', cls:'num', render:t=>num(t.n) }
    ], patterns.transitions.slice(0,10), { compact:true })
    + `<div class="note" style="margin-top:10px">${ic('info',15)}<span>The sequence is inferred from the order in which visits were entered on each day.
      It is a convenience for planning, not a finding about any caregiver, and it never moves a patient or changes a record by itself.</span></div>`) : '');
}

/* ------------------------------------------------------------ actions */
Object.assign(ACTIONS, {
  'dq-tab': (d) => go('quality', { tab:d.tab, page:1 }),
  'dq-rule': (d) => go('quality', { tab:(APPX.params||{}).tab||'all', rule:d.rule, page:1 }),
  'dq-page': (d) => go('quality', { ...(APPX.params||{}), page:+d.p }),
  'dq-open': (d) => go('patient', { id:d.id }),
  'dq-export': () => { download(`data-quality-${todayISO()}.csv`, DQ6.csv(AUTH.user)); toast('Exported',DQ6.hosted()?'Scoped findings exported. Shared-system waivers are not included.':'Scoped findings and local waivers are in the file.','ok'); },
  'dq-waive-form': (d) => {
    const key = d.key;
    const issue = DQ6.open(AUTH.user).find(i=>i.key===key);
    if(!issue) return toast('Nothing to waive','That finding no longer exists.','warn');
    openModal({ title:'Waive a data-quality finding', narrow:true, body:`<form data-form="dq-waive">
        <div class="note">${ic('alert',15)}<span>${esc(issue.text)}</span></div>
        <div class="field"><label>Reason for accepting it</label>
          <textarea class="input" name="reason" rows="3" required minlength="12" placeholder="Why this is acceptable, and what will correct it"></textarea></div>
        <div class="field"><label>Waived for (days)</label>
          <input class="input" type="number" name="days" min="1" max="365" value="${DQ6.WAIVER_DAYS}"></div>
        <input type="hidden" name="key" value="${esc(key)}">
      </form>`,
      footer:`<button class="btn btn-ghost" data-act="close-modal">Cancel</button>
        <button class="btn btn-primary" data-act="submit" data-form="dq-waive">Record waiver</button>` });
  },
  'dq-reopen': (d) => {
    const r = DQ6.reopen(AUTH.user, d.id);
    if(!r.ok) return toast('Not withdrawn', r.error, 'err');
    toast('Waiver withdrawn','The finding is back on the open list.','ok'); render();
  },
  'plan-open': (d) => go(d.view),
  'plan-add': (d) => {
    const r = PLAN6.add(AUTH.user, d.id);
    if(!r.ok) return toast('Not added', r.error, 'warn');
    toast('Added to today', `${r.patient.code} is on your plan for ${r.at}.`, 'ok'); render();
  }
});

Object.assign(FORMS, {
  'dq-waive': (d) => {
    const r = DQ6.waive(AUTH.user, String(d.get('key')), String(d.get('reason')), +(d.get('days')||DQ6.WAIVER_DAYS));
    if(!r.ok) return toast('Not waived', r.error, 'err');
    closeModal(); toast('Waived', `The finding is accepted until ${r.until}, with your reason recorded.`, 'ok'); render();
  }
});
