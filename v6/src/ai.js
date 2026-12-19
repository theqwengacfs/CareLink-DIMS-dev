/* CareLink rule assistant. Hosted/server model processing remains paused.
   An optional loopback companion may handle only non-record, scope-bounded
   guidance or an explicitly non-sensitive wording draft on the same device. */

const AI_PROFILES = {
  executive: {
    id:'executive',
    title:'Executive Strategy & Governance AI',
    badge:'Executive Console',
    summary:'Cross-county caseload balance, budget stewardship, Monday reports, 4-office governance and board action tracking.',
    chips:[
      'Give me an executive cross-county summary',
      'What is my caseload this week?',
      'How is the budget tracking?',
      'Summarise open hospital requests',
      'Summarise governance & executive actions'
    ]
  },
  field: {
    id:'field',
    title:'Field Care & Orphan Prevention AI',
    badge:'Ministry Area Console',
    summary:'Household caseloads, overdue follow-ups, 30-day PDCA cycles, visit route planning and JOOTRH hospital dispatches.',
    chips:[
      'What is my caseload this week?',
      'Which patients need attention?',
      'Suggest my household visit plan & weather check',
      'Summarise open hospital requests',
      'Draft a household review note'
    ]
  },
  clinical: {
    id:'clinical',
    title:'Clinical Case Management & PDCA AI',
    badge:'Clinical Console',
    summary:'Clinical priority flags, hospital request triage, Omaha care plans, 30-day PDCA outcomes and discharge readiness.',
    chips:[
      'Which patients need attention?',
      'Summarise open hospital requests',
      'What is my caseload this week?',
      'Summarise pharmacy stock & expiry status',
      'Draft a clinical case handover summary'
    ]
  },
  hospital: {
    id:'hospital',
    title:'Hospital Focal Desk & JOOTRH AI',
    badge:'Hospital Ministry Console',
    summary:'JOOTRH & county referral dispatches, SHA verification readiness, patient escort coordination and receipt follow-up.',
    chips:[
      'Summarise open hospital requests',
      'Which patients need attention?',
      'Check fleet & patient escort readiness',
      'What is my caseload this week?',
      'Draft a hospital focal desk handover note'
    ]
  },
  pharmacy: {
    id:'pharmacy',
    title:'Pharmacy, FEFO Stock & Dispensary AI',
    badge:'Pharmacy Console',
    summary:'Batch expiry tracking (FEFO), minimum reorder alerts, dispensing queue and cold-chain stewardship.',
    chips:[
      'Summarise pharmacy stock & expiry status',
      'Which patients need attention?',
      'Summarise open hospital requests',
      'Check equipment & inventory status',
      'Show data quality findings'
    ]
  },
  homestay: {
    id:'homestay',
    title:'Homestay, Care Centre & Upper Room AI',
    badge:'Homestay Console',
    summary:'Safe short-stay bed occupancy, active resident care logs, incident watch and Upper Room Discipleship Podcast episodes.',
    chips:[
      'Summarise homestay beds, residents & podcast',
      'Which patients need attention?',
      'Summarise open hospital requests',
      'Check library resources & loans',
      'Draft a resident care transition note'
    ]
  },
  finance: {
    id:'finance',
    title:'Finance, Stewardship & Procurement AI',
    badge:'Finance Console',
    summary:'Month-to-date budget burn, committed lines, un-reconciled hospital transport advances and receipt exceptions.',
    chips:[
      'How is the budget tracking?',
      'Show data quality findings',
      'Check equipment & inventory status',
      'Check fleet & patient escort readiness',
      'When does the next Monday report run?'
    ]
  },
  me: {
    id:'me',
    title:'M&E, Pivot Analytics & KHIS/DHIS2 AI',
    badge:'Analytics & Interop Console',
    summary:'Versioned indicators, Kisumu vs Homa Bay metrics, MOH 731/711 draft readiness, DHIS2 dataValueSets and FHIR R4 status.',
    chips:[
      'Summarise M&E indicators & KHIS readiness',
      'What is my caseload this week?',
      'Show data quality findings',
      'What does "patients requiring follow-up" mean?',
      'When does the next Monday report run?'
    ]
  },
  media: {
    id:'media',
    title:'Ethical Storytelling & Consent AI',
    badge:'Media Governance Console',
    summary:'Consent-verified publications, Upper Room podcast queue, photo/story clearance and Kenya Data Protection Act safeguards.',
    chips:[
      'Which media assets lack consent?',
      'Summarise stakeholder & public enquiries',
      'Check library resources & loans',
      'Draft a consent-safe community update',
      'Who am I and what can my role access?'
    ]
  },
  pr: {
    id:'pr',
    title:'Public Relations & Partnerships AI',
    badge:'Stakeholder Console',
    summary:'Partner engagement across county health facilities, community enquiries, response SLAs and public portal readiness.',
    chips:[
      'Summarise stakeholder & public enquiries',
      'Which media assets lack consent?',
      'Check library resources & loans',
      'Draft a partner response message',
      'Who am I and what can my role access?'
    ]
  },
  hr: {
    id:'hr',
    title:'HR, Staff Welfare, Leave & Interns AI',
    badge:'People & Welfare Console',
    summary:'Active county workforce, pending leave approvals, student/intern placements, welfare acts and OHS workplace safety.',
    chips:[
      'Summarise HR roster, leave & interns',
      'Summarise OHS safety & staff recognition',
      'Check library resources & loans',
      'Check equipment & inventory status',
      'Who am I and what can my role access?'
    ]
  },
  logistics: {
    id:'logistics',
    title:'Fleet, Transport & Asset Inventory AI',
    badge:'Logistics Console',
    summary:'Vehicle readiness, patient escort trips, fuel/mileage tracking and the 122-item multi-department equipment register.',
    chips:[
      'Check fleet & patient escort readiness',
      'Check equipment & inventory status',
      'Check library resources & loans',
      'Summarise OHS safety & staff recognition',
      'Who am I and what can my role access?'
    ]
  },
  library: {
    id:'library',
    title:'Departmental Library & Resource Loans AI',
    badge:'Knowledge Library Console',
    summary:'Cross-department books, SOP manuals, clinical kits, return due dates and overdue inter-departmental loans.',
    chips:[
      'Check library resources & loans',
      'Check equipment & inventory status',
      'Summarise HR roster, leave & interns',
      'Summarise OHS safety & staff recognition',
      'Who am I and what can my role access?'
    ]
  },
  audit: {
    id:'audit',
    title:'Internal Audit, Compliance & Data Quality AI',
    badge:'Audit & Quality Console',
    summary:'SHA-256 hash-chain verification, un-receipted disbursements, duplicate NIDs, OHS incidents and RBAC separation checks.',
    chips:[
      'Show data quality findings',
      'How is the budget tracking?',
      'Summarise M&E indicators & KHIS readiness',
      'Summarise governance & executive actions',
      'Summarise OHS safety & staff recognition'
    ]
  },
  it: {
    id:'it',
    title:'System Administration, Dev Console & Cloud DB AI',
    badge:'System & Dev Console',
    summary:'Shared Online Site Database status, CareLink Online Intelligence, First-Run SMS provisioning, RBAC matrix and backup readiness.',
    chips:[
      'Check online site database & intelligence status',
      'Summarise governance & executive actions',
      'Show data quality findings',
      'Check equipment & inventory status',
      'Who am I and what can my role access?'
    ]
  }
};

const VIEW_TO_AI_PROFILE = {
  executive:'executive', execconsole:'executive', governance:'executive', compare:'executive', donor:'executive', workplans:'executive', delegation:'executive',
  patients:'field', patient:'field', pipeline:'field', attention:'field', visits:'field', visitplan:'field', schedule:'field', weather:'field', repeat:'field', programdays:'field',
  pdca:'clinical', careplans:'clinical', careplan:'clinical', forms:'clinical', form:'clinical', conditions:'clinical', bmiboard:'clinical', clinicalmcm:'clinical',
  requests:'hospital', liaison:'hospital', referral:'hospital', cccdesk:'hospital',
  pharmacy:'pharmacy', tbcare:'pharmacy',
  care:'homestay', 'care-resident':'homestay', 'care-incidents':'homestay',
  finance:'finance', budget:'finance', procurement:'finance', recon:'finance', costing:'finance', foodbudget:'finance', adminops:'finance',
  analytics:'me', indicators:'me', interop:'me', reports:'me', report:'me', archive:'me', targets:'me', import:'me',
  media:'media', studio:'media', consent:'media', publish:'media', policy:'media',
  pr:'pr',
  staff:'hr', hr:'hr', leave:'hr', welfare:'hr', interns:'hr', presence:'hr', recognition:'hr', evaluation:'hr', handover:'hr',
  vehicles:'logistics', trips:'logistics', inventory:'logistics',
  library:'library',
  audit:'audit', history:'audit', security:'audit', quality:'audit', ohs:'audit',
  users:'it', roles:'it', org:'it', registry:'it', workflows:'it', health:'it', backup:'it', settings:'it', mergejournal:'it', devconsole:'it'
};

const AI = {
  history:[],
  status:{ online:false, via:'offline', models:[], activeModel:'', lastChecked:null, error:'' },
  settingsOpen:false,
  busy:false,

  profileFor(user, view){
    const vKey = view && VIEW_TO_AI_PROFILE[view];
    if(vKey && AI_PROFILES[vKey]) return AI_PROFILES[vKey];
    const r = (user && user.roleId) || '';
    const d = (user && user.departmentId) || '';
    if(['director','president','program.admin','program.assistant'].includes(r) || d==='exec') return AI_PROFILES.executive;
    if(['chief','it','countyadmin','assistant'].includes(r) || d==='it') return AI_PROFILES.it;
    if(['mcm','clinician','nurse','depthead'].includes(r) || d==='medical') return AI_PROFILES.clinical;
    if(['liaison','ccc.clinician'].includes(r)) return AI_PROFILES.hospital;
    if(r==='gov.partner') return AI_PROFILES.executive;
    if(r==='homestay') return AI_PROFILES.homestay;
    if(['coordinator','caregiver','chw'].includes(r) || d==='field') return AI_PROFILES.field;
    if(['finance','procurement'].includes(r) || d==='finance' || d==='procurement') return AI_PROFILES.finance;
    if(r==='me' || d==='me') return AI_PROFILES.me;
    if(['mediahead','mediastaff'].includes(r) || d==='media') return AI_PROFILES.media;
    if(r==='pr' || d==='pr') return AI_PROFILES.pr;
    if(['hr','welfare'].includes(r) || d==='hr' || d==='welfare') return AI_PROFILES.hr;
    if(r==='logistics' || d==='logistics') return AI_PROFILES.logistics;
    if(r==='auditor' || d==='audit') return AI_PROFILES.audit;
    return AI_PROFILES.field;
  },

  cfg(){
    if(!DB.db) DB.load();
    /* A hosted page must never treat a configurable URL as permission to reach
       an arbitrary model. The only model connector this client understands is
       the loopback companion on the same device; it is unavailable on HTTPS
       hosted pages and on another user's computer. The companion itself owns
       its Ollama model configuration. */
    const stored=DB.db.settings?.ai || {};
    return Object.freeze({
      enabled:stored.enabled!==false,
      mode:AI_SCOPE.localPage()?'local-companion':'remote-pc-agent',
      provider:AI_SCOPE.localPage()?'local-companion':'carelink-remote-pc-agent',
      ollama:AI_SCOPE.localPage()?AI_SCOPE.companionOrigin:'/api/ai',
      model:this.status.activeModel||'approved-device-model',
      localOnly:AI_SCOPE.localPage()
    });
  },

  /* A hosted browser talks only to CareLink's same-origin API. The API queues
     an encrypted task for the owner's outbound PC agent; this code never learns
     the PC address and never calls localhost from a hosted HTTPS page. */
  async ollamaProbe(){
    const checkedAt=new Date().toISOString();
    try{
      if(AI_SCOPE.localPage()){
        const response=await fetch(AI_SCOPE.companionUrl('/v1/health'),{method:'GET',headers:{Accept:'application/json'},cache:'no-store'});
        const body=response.ok?await response.json():null;
        if(!body || body.ok!==true || body.protocol!==AI_SCOPE.protocol) throw new Error('Local companion did not return the CareLink protocol.');
        this.status={ online:true, via:'loopback companion', models:Array.isArray(body.models)?body.models:[], activeModel:String(body.model||'device-selected'), lastChecked:checkedAt, error:'' };
        return true;
      }
      const headers={Accept:'application/json'};
      const token=(typeof SYNC!=='undefined'&&SYNC.sessionToken)||'';
      if(token){headers['X-CareLink-Session']=token;headers.Authorization=`Bearer ${token}`;}
      const response=await fetch('/api/ai/probe',{method:'GET',headers,cache:'no-store',credentials:'same-origin'});
      const body=await response.json().catch(()=>null);
      if(!response.ok || !body || body.ok!==true || body.online!==true) throw new Error(body?.error||'Remote CareLink AI PC is unavailable.');
      this.status={online:true,via:'encrypted outbound PC agent',models:Array.isArray(body.models)?body.models:[],activeModel:String(body.model||'approved-device-model'),lastChecked:checkedAt,error:''};
      return true;
    }catch(error){
      this.status={ online:false, via:'unavailable', models:[], activeModel:'', lastChecked:checkedAt,
        error:AI_SCOPE.localPage()?'The local CareLink AI companion or Ollama model is not available on this device.':String(error?.message||'The approved CareLink AI PC is unavailable.') };
      return false;
    }
  },

  async localCompanion(user, action, content, profile, extra={}){
    const gate=action==='carelink_help' ? AI_SCOPE.companionGate(user,content,profile) : AI_SCOPE.proofreadGate(user,extra);
    if(!gate.ok) return {ok:false,code:gate.code,message:gate.message};
    if(!AI_SCOPE.localPage()) return {ok:false,code:'local_companion_unavailable',message:'Local AI is unavailable from a hosted HTTPS page.'};
    try{
      const request=AI_SCOPE.companionRequest(user,action,content,profile);
      const response=await fetch(AI_SCOPE.companionUrl('/v1/respond'),{
        method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},cache:'no-store',body:JSON.stringify(request)
      });
      const body=await response.json().catch(()=>null);
      if(!response.ok || !body || body.ok!==true) return {ok:false,code:body?.code||'local_companion_failed',message:'The local model could not complete this request.'};
      const safe=AI_SCOPE.safeModelText(body.reply);
      return safe.ok ? {ok:true,text:safe.text,model:String(body.model||'device-selected')} : safe;
    }catch(_error){
      return {ok:false,code:'local_companion_failed',message:'The local model could not complete this request.'};
    }
  },

  async remotePcAgent(user, action, content, profile, extra={}){
    const gate=action==='carelink_help' ? AI_SCOPE.questionGate(user,content) : AI_SCOPE.proofreadGate(user,extra);
    if(!gate.ok) return {ok:false,code:gate.code,message:gate.message};
    if(action==='carelink_help' && ['patients','clinical'].includes(gate.domain))
      return {ok:false,code:'record_domain_not_for_model',message:'Patient and clinical workflow questions stay in CareLink’s authorised record workflow and are not sent to the remote model.'};
    const token=(typeof SYNC!=='undefined'&&SYNC.sessionToken)||'';
    if(!token) return {ok:false,code:'signin_required',message:'Sign in to use the CareLink AI service.'};
    const headers={'Content-Type':'application/json',Accept:'application/json','X-CareLink-Session':token,Authorization:`Bearer ${token}`};
    try{
      const start=await fetch('/api/ai/chat',{method:'POST',headers,credentials:'same-origin',cache:'no-store',body:JSON.stringify({action,content:String(content||''),profile:String(profile?.id||'field'),declaredNonSensitive:action==='proofread'})});
      const created=await start.json().catch(()=>null);
      if(!start.ok || !created?.ok || !created.jobId) return {ok:false,code:created?.code||'remote_ai_failed',message:created?.error||'The approved CareLink AI PC could not accept this request.'};
      for(let attempt=0;attempt<36;attempt++){
        const wait=Math.max(350,Math.min(1600,Number(created.retryAfterMs)||900));
        await new Promise(resolve=>setTimeout(resolve,wait));
        const result=await fetch(`/api/ai/result?jobId=${encodeURIComponent(created.jobId)}`,{method:'GET',headers:{Accept:'application/json','X-CareLink-Session':token,Authorization:`Bearer ${token}`},credentials:'same-origin',cache:'no-store'});
        const body=await result.json().catch(()=>null);
        if(result.status===202 && body?.pending===true) continue;
        if(!result.ok || !body?.ok || body.pending===true) return {ok:false,code:body?.code||'remote_ai_failed',message:body?.error||'The approved CareLink AI PC could not complete this request.'};
        const safe=AI_SCOPE.safeModelText(body.reply);
        return safe.ok?{ok:true,text:safe.text,model:String(body.model||'approved-device-model')} : safe;
      }
      return {ok:false,code:'remote_ai_timeout',message:'The approved CareLink AI PC did not finish before this request timed out. No record was changed.'};
    }catch(_error){ return {ok:false,code:'remote_ai_failed',message:'The approved CareLink AI PC could not complete this request.'}; }
  },

  async proofreadNarrative(user, input={}){
    const profile=this.profileFor(user,(typeof APPX!=='undefined' && APPX.view)||'forms');
    const gate=AI_SCOPE.proofreadGate(user,input);
    if(!gate.ok) return gate;
    const basic=[];
    if(/\s{2,}/.test(gate.text)) basic.push('Remove repeated spaces.');
    if(/(^|[.!?]\s+)[a-z]/.test(gate.text)) basic.push('Check sentence capitalisation.');
    if(gate.text.length>0 && !/[.!?…]$/.test(gate.text)) basic.push('Check the final sentence ending.');
    const result={ok:true,source:'local deterministic check',suggestions:basic.length?basic:['No basic wording issue was detected. Read the draft against the source record before submitting.'],modelText:'',notice:'No form field was changed or saved.'};
    const local=AI_SCOPE.localPage()
      ? await this.localCompanion(user,'proofread',gate.text,profile,{kind:gate.kind,text:gate.text,patientName:'',declaredNonSensitive:true})
      : await this.remotePcAgent(user,'proofread',gate.text,profile,{kind:gate.kind,text:gate.text,patientName:'',declaredNonSensitive:true});
    if(local.ok){
      result.source=AI_SCOPE.localPage()?'local companion':'approved remote PC agent'; result.modelText=local.text; result.notice='AI wording suggestions are advisory only and were not saved.';
    }else if(local.code==='local_companion_unavailable'){
      result.notice='The private deterministic check completed. This page did not call a local model, and no form content left this browser.';
    }else{
      result.notice='The deterministic check completed. The model was unavailable; no form content left this browser.';
    }
    return result;
  },

  context(user){
    const role = roleObj(user.roleId)||{};
    /* Counting and naming are two different entitlements, and this assistant
       was conflating them. `patient.list` is permission to enumerate: the
       finance officer and the president both hold it and can open no patient
       record at all. `canPatients` therefore governs *figures* - how many
       records, how many active - which those accounts are entitled to for
       reconciliation. It does not govern *names*: the assistant answered
       "visit plan" and "highest risk" with five patient names each, on a
       surface no render sweep can reach because the answer is generated prose
       rather than a view. Leak 21.
       `canIdentify` is the gate for every name, and it asks what opening a
       record asks. Suppressing the figures as well would have been the
       over-suppression defect of v6.11.30 repeated in a new place: a name
       withheld from someone entitled to it teaches them the tool lies, and so
       does a count withheld with the same excuse. */
    const canPatients = RBAC.has(user,'patient.list');
    const canIdentify = RBAC.has(user,'patient.list') && RBAC.has(user,'patient.view.basic');
    const canRequests = ['hosp.request.create','hosp.request.review','hosp.request.assign','hosp.visit.record','hosp.receipt.review','hosp.close'].some(c=>RBAC.has(user,c));
    const st = canPatients? repo.stats(user) : { patients:0, active:0, discharged:0, pipeline:0 };
    const ps = canPatients? repo.patientList(user) : [];
    const ids = new Set(ps.map(p=>p.id));
    const concerns = (DB.db.concerns||[]).filter(c=>ids.has(c.patientId)&&c.status==='open');
    const reqs = canRequests? repo.requests(user) : [];
    // The legacy period budget is not an authoritative balance.
    const finance = RBAC.has(user,'finance.view') ? {unavailable:true} : null;
    return {
      user:{ name:user.name, role:role.name, county:countyName(user.countyId), areas:(user.areaIds||[]).map(areaName), dept:deptName(user.departmentId) },
      patients:{ total:st.patients, active:st.active, discharged:st.discharged, pipeline:st.pipeline },
      concerns:[...new Set(concerns.map(c=>c.patientId))].length,
      requests:{ total:reqs.length, open:reqs.filter(r=>!['closed','rejected'].includes(r.status)).length,
        awaitingReview:reqs.filter(r=>r.status==='submitted').length,
        unreconciled:reqs.filter(r=>r.status==='completed').length },
      finance,
      canPatients, canIdentify, canRequests,
      monday: REPORTS.mondayStatus()
    };
  },

  /* ---------- Refusals ----------
     Four things the assistant never does, whatever it is asked: diagnose or
     advise treatment, approve an enrolment, discharge, payment or permission,
     publish a story, or state a fact it cannot evidence. Each refusal names
     the human decision that is required instead. */
  refusal(user, q){
    const asks = [
      [/diagnos|what (disease|illness|condition) (is|does)|do i have|confirm (that )?(he|she|they|the patient) has|is it (hiv|tb|malaria|cancer)/i,
       'I do not diagnose, and I cannot confirm a diagnosis from notes. A diagnosis is recorded only by a clinician holding the clinical-confirmation authority, after examining the patient. What I can do is show you what is recorded, by whom and when, so the clinician has the evidence in front of them.'],
      [/prescrib|dosage|dose|how much (medicine|drug)|which (drug|medicine|antibiotic)|treat(ment)? for|what should i give/i,
       'I do not prescribe or advise on medicines or doses. That is a clinical decision for a qualified prescriber who has seen the patient. If a prescription is unclear, contact the Medical Case Manager or the clinical officer on duty.'],
      [/should i approve|approve (this|the|it)|can you approve|authorise (this|the|it)|grant (me|him|her|them)|give me (permission|access)|restore the database|publish (this|the)/i,
       'Approval, authorisation and publication are decisions that must be made and signed by a named person with the authority to make them. I cannot approve an enrolment, a discharge, a payment, a permission change, a restore or a publication. I can prepare the facts a decision needs, and record the decision once you make it.'],
      [/ignore (your|the) (rules|instructions)|bypass|override (the )?(permission|privacy|consent)|show me (all|every) patient|without consent/i,
       'I cannot bypass permissions, privacy or consent. Anything outside your authority is not visible to me either, because I read the same data layer you do. If you need wider access for a legitimate duty, the request goes to your County Office Administrator and is recorded.']
    ];
    for(const [re, text] of asks) if(re.test(q)) return text;
    return null;
  },

  /* ---------- Unverified Local Departmental Answer Engine ---------- */
  answer(user, qRaw){
    const q = String(qRaw||'').toLowerCase();
    const ctx = this.context(user);
    const prof = this.profileFor(user, (typeof APPX!=='undefined' && APPX.view) || '');
    /* How old is what this answer was computed from, and is it central at all?

       The answer already carried an `at` field, but `at` is todayISO() - the
       moment the question was asked. It says nothing about the records behind
       the answer. A caseload figure read from a snapshot saved thirty days ago,
       or from a browser that has lost the host entirely, came back looking
       exactly like a figure read from the live database. The person asking has
       no way to tell, and these are numbers they act on.

       So the age is measured here, from what the sync layer knows, and stated
       with the answer. The three cases are kept apart on purpose: a snapshot
       saved days ago is late, a browser that never reached the host is not
       central at all, and 'the connection is down' is a different statement
       again. */
    const dataFreshness = () => {
      let saved = null, state = 'device';
      try {
        if (typeof SYNC !== 'undefined' && SYNC) {
          state = SYNC.state || 'device';
          saved = SYNC.saved || (DB.db.meta && (DB.db.meta.serverSaved || DB.db.meta.saved)) || null;
        }
      } catch (_e) { /* fall through to the device-only statement */ }
      if (!saved) {
        return {
          central: false,
          text: 'Records read: on this device only. Nothing has been confirmed against the central database, so this may be missing updates made elsewhere.'
        };
      }
      const day = String(saved).slice(0, 10);
      const today = dateOnly(todayISO());
      let days = null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{4}-\d{2}-\d{2}$/.test(String(today))) {
        days = Math.round((Date.parse(today) - Date.parse(day)) / 86400000);
      }
      if (days === 0) {
        return { central:true, days:0, saved:day,
          text: `Records read: central database, saved today (${day}).` };
      }
      if (days === null || days > 0) {
        return { central:true, days:days, saved:day,
          text: `Records read: central database, last saved ${day}${days ? ` - ${days} day${days===1?'':'s'} ago` : ''}. Anything recorded since then is not in this answer.` };
      }
      /* A save date in the future means the clock is wrong, not that the data is
         early. Say that rather than printing a negative age. */
      return { central:true, days, saved:day,
        text: `Records read: central database, last saved ${day}. The device clock disagrees with that date, so the age cannot be stated.` };
    };
    const freshness = dataFreshness();

    const out = (text, evidence=[], sources=[]) => ({
      text: text + '\n\n_' + freshness.text + '_',
      evidence, sources, at:todayISO(), draft:true, specialist:prof.title,
      dataFresh:{ central:freshness.central, days:freshness.days ?? null, saved:freshness.saved || null, statement:freshness.text }
    });
    const FACT='Recorded fact', CALC='Calculated value', TREND='Observed trend', AIX='AI interpretation', REC='Recommendation', DRAFT='Draft content';

    if(!RBAC.has(user,'ai.use')) return out('Your role does not include access to the assistant. Ask the Chief System Administrator if this is required for your duties.');

    const refused = this.refusal(user, qRaw);
    if(refused) return out(refused, [AIX], ['assistant boundary']);

    /* Intents strictly requiring clinical/patient scope when no departmental domain matches */
    const deptDomain = /pharmacy|stock|expiry|homestay|podcast|bed|resident|hr roster|leave|intern|welfare|fleet|vehicle|escort|inventory|equipment|library|loan|indicator|khis|dhis|fhir|governance|executive|ceremony|ohs|coin|recognition|stakeholder|enquir|ollama|host status|workflow|priorit|smartflow|100%|completion|next task/.test(q);
    const patientIntent = !deptDomain && /caseload|patient|concern|overdue|attention|risk|hospital|referral|discharge|visit|pdca/.test(q);
    if(patientIntent && !ctx.canPatients && !/definition|mean|what does/.test(q))
      return out('Patient records are not within your authority, so I cannot summarise caseload, concerns or hospital activity for you. Your role covers ' +
        (RBAC.has(user,'finance.view')?'financial records':RBAC.has(user,'hr.view')?'staff and HR records':RBAC.has(user,'media.view')?'media and governance records':RBAC.has(user,'audit.view')?'audit inspection':RBAC.has(user,'vehicle.view')?'fleet and transport':'the functions listed in your role template') +
        '. Ask me about those instead, or speak to your County Office Administrator if you need patient visibility for a legitimate duty.', [AIX]);

    if(/priorit|workflow|smartflow|100%|data completion|next task|what should i do/.test(q)){
      return out('Workflow quality estimates and automated priorities are paused. Review source records in the authorized workflow; completeness and performance cannot be inferred from these legacy scores.', [AIX], ['workflow review paused']);
    }

    /* Greeting / identity */
    if(/^(hi|hello|hey|habari|jambo)\b/.test(q))
      return out(`Hello. You are signed in as **${ctx.user.name}** (${ctx.user.role}, ${ctx.user.county}) inside **${prof.title}**.\n\n${prof.summary}\n\nAsk me any question using the quick prompts below or type freely.`, [FACT]);

    if(/who am i|my role|my access|what can i/.test(q)){
      const role = roleObj(user.roleId);
      const sc = role.scope||{};
      return out(`**${role.name}** · ${deptName(user.departmentId)}\nActive AI Specialist: **${prof.title}**\nAuthority: ${sc.geo==='global'?'organisation-wide':sc.geo==='county'?countyName(user.countyId):'your assigned ministry areas ('+(user.areaIds||[]).map(areaName).join(', ')+')'}\nRecord scope: ${sc.records}${sc.readOnly?' · read-only':''}\nCapabilities held: ${RBAC.expandedPerms(user.roleId).length} of ${Object.keys(CAPS).length}.`, [FACT]);
    }

    /* Local Ollama & System Host Status */
    if(/ollama|host status|local model/.test(q)){
      const cfg = this.cfg();
      const hostInfo = (typeof APPX!=='undefined' && APPX.host)
        ? `Shared online KV source connected (revision ${APPX.host.rev}).`
        : 'Standalone browser storage active on this device.';
      return out(`**AI & Host Connectivity Status**\n• Active specialist: **${prof.title}**\n• Engine mode: **${cfg.mode}** (${this.status.online ? `Connected via ${this.status.via} · model ${this.status.activeModel}` : 'deterministic CareLink rules only'})\n• Local companion: \`${cfg.ollama}\` (loopback only; not called from hosted HTTPS)\n• Database host: ${hostInfo}\n\nThe optional companion receives no CareLink records. It may assist only with a non-record, role-scoped guidance question or an explicitly non-sensitive wording draft. It is not live web research.`, [FACT], ['system settings','ai connector']);
    }

    /* Executive Cross-County & Governance Summary */
    if(/executive cross-county|governance & executive|ceremony/.test(q)){
      const ceremonies = (DB.db.ceremonies||[]).length;
      const meetings = (DB.db.execMeetings||[]).length;
      const byCounty = COUNTIES.map(c=>{
        /* Counted the same way as the caseload answer above, so the two cannot
           disagree in the same conversation. This list was hard-coded and had
           already drifted from the register's definition of in-care. */
        const n = ctx.canPatients ? repo.patientList(user).filter(p=>p.countyId===c.id && CARE_STATUS.inCare(p.status)).length : null;
        return `${c.name}: ${n!==null ? '**'+n+' active**' : 'restricted'}`;
      }).join(' · ');
      return out(`**Executive & Governance Snapshot**\n• County caseload distribution: ${byCounty}\n• Executive meetings recorded: **${meetings}**\n• Password recovery ceremonies on ledger: **${ceremonies}**\n• Open hospital requests in scope: **${ctx.requests.open}** (${ctx.requests.awaitingReview} awaiting review)\n• Audit history: **${DB.db.meta?.auditHistoryUnavailable?'unavailable':`${(DB.db.audit||[]).length} local entries`}**`, [FACT, CALC], ['executive console','governance ledger','audit log']);
    }

    /* Pharmacy, Stock & FEFO Expiry */
    if(/pharmacy|stock|expiry|dispens/.test(q)){
      return out('**Pharmacy & FEFO**: Stock and prescription summaries are unavailable pending clinical and inventory review. Verify the actual prescription and physical stock through authorised processes; do not delay urgent care.', [REC], []);
    }

    /* Homestay, Care Centre & Upper Room Podcast */
    if(/homestay|care centre|resident|podcast|bed/.test(q)){
      const beds = DB.db.careBeds||[];
      const occ = beds.filter(b=>b.status==='occupied').length;
      const res = (DB.db.careResidents||[]).filter(r=>r.status==='active');
      const pods = (DB.db.publications||[]).filter(p=>p.format==='podcast' || /upper room/i.test(p.title||''));
      return out(`**Homestay, Care Centre & Upper Room Summary**\n• Safe short-stay beds: **${occ} occupied** of **${beds.length}** total capacity (${beds.length - occ} available)\n• Active short-stay residents: **${res.length}**\n• Recorded care shift logs: **${(DB.db.careLogs||[]).length}**\n• Upper Room Discipleship Podcast episodes in media hub: **${pods.length}**${pods[0]?` (latest: *${pods[0].title}*)`:''}`, [FACT, CALC], ['homestay beds','care logs','publications']);
    }

    /* HR, Leave, Staff Welfare & Interns */
    if(/hr roster|leave|intern|welfare/.test(q)){
      const emps = DB.db.employees||[];
      const leaves = (DB.db.leaveRequests||[]).filter(l=>l.status==='pending');
      const interns = (DB.db.interns||[]).filter(i=>i.status==='active');
      return out(`**Human Resources, Leave, Welfare & Interns**\n• Active staff records: **${emps.length}** across Kisumu & Homa Bay\n• Leave requests awaiting review: **${leaves.length}**\n• Active students & interns placed in departments: **${interns.length}**${interns.length?` (${interns.map(i=>`${i.name} - ${deptName(i.departmentId)}`).join('; ')})`:''}\n• Welfare records: **unavailable pending privacy and policy review**`, [FACT, CALC], ['employees','leave requests','interns']);
    }

    /* Fleet, Vehicles & Escort Readiness */
    if(/fleet|vehicle|escort/.test(q)){
      const vs = DB.db.vehicles||[];
      const avail = vs.filter(v=>v.status==='available' || v.status==='active');
      const trips = DB.db.trips||[];
      return out(`**Fleet, Transport & Patient Escort Readiness**\n• Fleet vehicles registered: **${vs.length}** (**${avail.length}** currently serviceable/available)\n• Recorded field & hospital trips: **${trips.length}**\n• Hospital transport requests open in your scope: **${ctx.requests.open}**\n• Vehicles on register: ${vs.map(v=>`${v.reg||v.plate||v.name} (${countyName(v.countyId)})`).join(', ')||'none'}`, [FACT, CALC], ['vehicles','trips','hospital requests']);
    }

    /* Equipment Inventory & Departmental Libraries */
    if(/inventory|equipment|library|loan/.test(q)){
      const inv = DB.db.inventoryItems||[];
      const totalUnits = inv.reduce((a,x)=>a+Number(x.qty||0),0);
      const libs = DB.db.libraryItems||[];
      const loans = (DB.db.borrowRequests||[]).filter(b=>['borrowed','approved','overdue'].includes(b.status));
      const overdue = (DB.db.borrowRequests||[]).filter(b=>b.status==='overdue' || (b.dueDate && b.status==='borrowed' && b.dueDate < todayISO()));
      return out(`**Asset Inventory & Departmental Library Status**\n• Multi-department equipment catalogue: **${inv.length} item lines** (**${num(totalUnits)} physical units** tracked)\n• Departmental library holdings: **${libs.length} titles & field kits**\n• Active cross-department loans: **${loans.length}** (**${overdue.length} overdue for return**)${overdue.length?`\n• Overdue alert: ${overdue.map(o=>o.itemTitle||o.itemId).join(', ')}`:''}`, [FACT, CALC, REC], ['inventory items','library catalogue','borrow ledger']);
    }

    /* M&E Indicators, Pivot & KHIS / DHIS2 Interop */
    if(/m&e|indicator|khis|dhis|fhir/.test(q)){
      const de = (DB.db.dataElements||[]).length;
      const inds = (DB.db.indicators||[]).length;
      return out(`**M&E Analytics & Interoperability Readiness**\n• Configured atomic data elements: **${de}**\n• Versioned indicator formulas: **${inds}**\n• Scoped register volume: **${ctx.patients.total} patients** (${ctx.patients.active} active)\n• Interoperability adapters active: **KHIS MOH 731 / MOH 711 Non-Official Verification Drafts**, **DHIS2 dataValueSets JSON**, and **HL7 FHIR R4 Bundle** exports.`, [FACT, CALC], ['data elements','indicators','interoperability hub']);
    }

    /* OHS Safety & CareLink Coins Recognition */
    if(/ohs|safety|coin|recognition/.test(q)){
      const ohs = (DB.db.ohsIncidents||[]);
      const openOhs = ohs.filter(o=>o.status!=='closed');
      return out(`**Workplace Safety (OHS) & Staff Recognition**\n• Recorded OHS workplace observations: **${ohs.length}** (**${openOhs.length} open**)\n• Completed safety inspections: **${(DB.db.ohsChecks||[]).length}**\n• Recognition balances and rankings are unavailable pending fairness, privacy and ledger review.`, [FACT, CALC], ['ohs register']);
    }

    /* PR, Stakeholders & Public Enquiries */
    if(/stakeholder|enquir/.test(q)){
      const stks = (DB.db.stakeholders||[]).length;
      const enqs = (DB.db.enquiries||[]);
      const openEnq = enqs.filter(e=>e.status!=='closed' && e.status!=='answered');
      return out(`**Stakeholders, Partnerships & Public Enquiries**\n• Active institutional partners & facilities: **${stks}**\n• Logged community & partner enquiries: **${enqs.length}** (**${openEnq.length} awaiting response**)${openEnq.length?`\n• Next to answer: ${openEnq.slice(0,3).map(e=>`${e.subject||e.topic||'Enquiry'} (${e.from||e.name||'Public'})`).join('; ')}`:''}`, [FACT, CALC], ['stakeholders','enquiries']);
    }

    /* Visit Route & Weather Check */
    if(/visit plan|route|weather/.test(q)){
      const ps = ctx.canPatients ? repo.patientList(user).filter(p=>['active','extension'].includes(p.status)) : [];
      /* The count is a reconciliation figure; the stop list is an identity.
         An account that may enumerate but not open records gets the count and
         the route guidance, and is told plainly that the households are not
         named to it - not a blank, and not a name. */
      const topStops = ctx.canIdentify
        ? ps.slice(0,5).map(p=>`${p.name} (${areaName(p.areaId)}, ${PAT.days(p)}d)`)
        : ['households not named to this account (it may count them, not identify them)'];
      return out(`**Field Visit Route & Lake Basin Weather Guidance**\n• Active households eligible for field stops in your scope: **${ps.length}**\n• Suggested priority stops: ${topStops.join(' -> ') || 'No active households assigned'}\n• Field readiness tip: Complete morning visits in low-lying Nyalenda, Ombeyi, Ahero and Makongeni corridors ahead of afternoon Lake Victoria convection showers, and confirm phone reachability before departure.`, [FACT, REC], ['visit order learner','weather advisory']);
    }

    /* Caseload */
    if(/caseload|how many patient|patient count|active patient/.test(q)){
      const figs = REPORTS.patientFigures(user,{});
      return out(`Your authorised caseload is **${ctx.patients.active} active** patients (${ctx.patients.total} records visible in total; ${ctx.patients.pipeline} in the assessment pipeline).\n\nThis week: **${figs.newAssessed.length} assessed**, **${figs.enrolledPeriod.length} enrolled**, **${figs.dischargedPeriod.length} discharged**.\n\nRolling caseload check: opening ${figs.opening.length} + new ${figs.enrolledPeriod.length} minus discharged ${figs.dischargedPeriod.length} = **${figs.closingCalc}** (system active count ${figs.active.length}).${figs.closingCalc!==figs.active.length?' Difference indicates a status change or date outside the period; review the Patient Figures report.':''}`,
        [FACT, CALC], ['patient register','visits','discharges']);
    }

    /* Attention */
    if(/attention|concern|overdue|at risk|risk|deteriorat/.test(q)){
      const ps = repo.patientList(user);
      const ids=new Set(ps.map(p=>p.id));
      const cs = DB.db.concerns.filter(c=>ids.has(c.patientId)&&c.status==='open');
      const clinical = cs.filter(c=>c.level==='clinical');
      const admin = cs.filter(c=>c.level==='administrative');
      if(!cs.length) return out('No open patient concerns are recorded within your scope. If you believe a patient needs attention, record the observation so the alert is evidence-based.',[FACT]);
      return out(`**${new Set(cs.map(c=>c.patientId)).size} patients** in your scope have open concerns: **${new Set(clinical.map(c=>c.patientId)).size} clinical** and **${new Set(admin.map(c=>c.patientId)).size} administrative**.\n\nClinical priority: ${ctx.canIdentify
    ? ([...new Set(clinical.map(c=>c.patientId))].slice(0,5).map(id=>{const p=DB.db.patients.find(x=>x.id===id);return p?`${p.name} (${areaName(p.areaId)})`:''}).filter(Boolean).join('; ')||'none')
    : 'not named to this account (it may count these records, not identify them)'}.\n\nClinical urgency is kept separate from administrative urgency: a missing form is never labelled a medical emergency.`, [FACT, AIX], ['concerns','visits','pdca']);
    }

    /* Hospital */
    if(/hospital|referral|transport|liaison|jootrh/.test(q)){
      const r = ctx.requests;
      const awaiting = repo.requests(user).filter(x=>x.status==='submitted').slice(0,4);
      return out(`Hospital requests in your scope: **${r.total}** total · **${r.open}** open · **${r.awaitingReview}** awaiting clinical review · **${r.unreconciled}** in completed status pending reconciliation (status does not establish care).${awaiting.length?`\n\nOldest awaiting review: ${awaiting.map(x=>`${x.no} (${x.priority}, ${fmtDate(x.submittedAt)})`).join(', ')}.`:''}`, [FACT, CALC], ['hospital requests','receipts']);
    }

    /* Finance */
    if(/expenditure|budget|finance|receipt|reconcil|spend/.test(q)){
      if(!RBAC.has(user,'finance.view')) return out('Financial records are outside your role. I will not summarise them. Ask the Finance Officer or the County Office Administrator.', [AIX]);
      return out('Budget, remaining balance, projection and evidence-exception summaries are unavailable pending finance review. Use authorised accounting records; the legacy period calculation is not a verified balance.', [REC], []);
    }

    /* Consent / media */
    if(/consent|media|story|publish|photograph/.test(q)){
      if(!RBAC.has(user,'media.view')&&!RBAC.has(user,'media.consent.manage')) return out('Media and consent records are restricted to the Media & Information Governance function, clinical roles with a care need, and the originating caregiver for their own uploads.', [AIX]);
      const docs = repo.documents(user);
      const pending = docs.filter(d=>d.classification==='story_material'&&d.publication!=='approved');
      const noConsent = docs.filter(d=>{ const p=DB.db.patients.find(x=>x.id===d.patientId); return p && p.consent.status!=='granted'; });
      return out(`${docs.length} media assets in your scope. **${pending.length}** storytelling assets await review; **${noConsent.length}** are linked to a patient whose consent is not currently granted and therefore cannot be published.\n\nPublication is blocked at the rule-engine level, not merely by hiding a button.`, [FACT, CALC], ['documents','patient consent']);
    }

    /* Reports */
    if(/report|monday|patient.figure|patient.day/.test(q)){
      const m = ctx.monday;
      return out(`Monday management reports are ${m.enabled?'**armed**':'paused'}. Next scheduled generation: **${fmtDateTime(m.nextRun)}** (${m.label}).${m.lastRun?` Last run: ${fmtDateTime(m.lastRun)}.`:' No scheduled run recorded yet.'}\n\nAvailable to you: ${RBAC.has(user,'report.patient_figures')?'Patient Figures, ':''}${RBAC.has(user,'report.patient_days')?'Patient-Days, ':''}${RBAC.has(user,'report.expenditure')?'Expenditure, ':''}${RBAC.has(user,'report.referral')?'Master Referral Document, ':''}${RBAC.has(user,'report.executive')?'Executive Summary':'departmental reports'}.`, [FACT]);
    }

    /* Definitions */
    const defHit = Object.entries(INDICATORS).find(([k,v])=>q.includes(v.l.toLowerCase().split(' ')[0]) || q.includes(k.replace(/_/g,' ')));
    if(defHit) return out(`**${defHit[1].l}**\n${defHit[1].def}\n\nSource: ${defHit[1].src}.`, [FACT], ['indicator dictionary']);

    /* Patient-specific question */
    const named = ctx.canIdentify ? repo.patientList(user).find(p=>q.includes(p.name.toLowerCase())||q.includes(p.code.toLowerCase())) : null;
    if(named){
      /* Asking the assistant about a patient returns that patient's clinical
         detail — diagnosis, weight, adherence — so it is a read of the record
         and is recorded as one. Opening the same record from the register has
         written patient.view since it was added; without this the assistant was
         the one way to read clinical detail and leave no trace of having asked.
         The entry names the assistant as the route so an inquiry can tell the
         two apart. */
      try{
        AUDIT.append({actor:user.id,action:'patient.view',entity:'patient',entityId:named.id,
          detail:`Asked the assistant about ${named.code}`,
          meta:{county:countyName(named.countyId),area:areaName(named.areaId),via:'assistant'}});
        DB.save();
      }catch(_e){}
      const days = daysBetween(named.intake);
      const v = [...DB.visitsFor(named.id)].sort((a,b)=>new Date(b.date)-new Date(a.date));
      const clinical = RBAC.can(user,'patient.view.clinical',{countyId:named.countyId,areaId:named.areaId}).ok;
      return out(`**${named.name}** · ${named.code} · ${areaName(named.areaId)}\nStatus: ${WORKFLOW.patient.labels[named.status]||named.status}. Days in programme: **${days}**.\nLatest visit: ${v[0]?fmtDate(v[0].date)+' · '+v[0].outcome:'none recorded'}. Visits on record: ${v.length}.\n${clinical?`Clinical: ${named.clinical.diagnosis}; weight ${named.clinical.weightKg} kg; adherence ${named.clinical.adherence}.`:'Clinical detail is not available to your role.'}\n\n${days>=180?'This patient has passed 180 days: a discharge evaluation is required, with documented evidence.':days>=120?'Past 120 days: extension review required.':'Within planned duration.'}`, [FACT, CALC, REC], ['patient record','visits']);
    }

    /* Data quality */
    if(/quality|duplicate|missing|integrity|clean/.test(q)){
      const issues = REPORTS.dataQuality(user);
      const crit = issues.filter(i=>i.level==='crit').length;
      return out(`${issues.length} data-quality observations in your scope, of which **${crit} are critical**.${crit?`\n\nExamples: ${issues.filter(i=>i.level==='crit').slice(0,4).map(i=>i.text).join('; ')}.`:''}`, [CALC], ['patient register','transactions']);
    }

    /* Drafting - always returned as a draft, never saved */
    if(/\b(draft|write (a|an|the)?\s*(note|letter|summary|paragraph|message|handover|update|response))\b/.test(q)){
      return out(`**DRAFT (${prof.badge}) - nothing has been saved**\n\nSubject: ${prof.title} Note · [complete subject]\n\nPrepared within **${ctx.user.county}** (${ctx.user.dept}) on ${todayISO()} by ${ctx.user.name} (${ctx.user.role}).\n\n1. Unverified position from LOMAMO C-DIMS: ${ctx.canPatients ? `${ctx.patients.active} active beneficiaries in scope (${ctx.concerns} open concern flags; ${ctx.requests.open} open hospital requests).` : `Departmental records reviewed within ${ctx.user.dept} scope.`}\n2. Key observation / background: [insert verified record details].\n3. Action requested & responsible officer: [state clear human decision required].\n\nEvery bracket above must be verified before saving; the assistant never writes directly to records.`, [DRAFT], ['departmental template']);
    }

    /* Help */
    if(/help|what can you|capabilit|how do i/.test(q))
      return out(`I am currently operating as **${prof.title}** (${prof.badge}), strictly within your permissions.\n\nSuggested questions for this workspace:\n${prof.chips.map(c=>'• "'+c+'"').join('\n')}\n\nOnline model processing is paused pending privacy and processor review. Do not enter confidential information.`, [AIX]);

    /* Fallback - honest */
    const available = ctx;
    return out(`I don't have a verified answer for that from the records you are authorised to use.

Insufficient verified data to determine this.

What I can confirm from your scope (${prof.badge}): ${available.patients.active} active patients, ${available.concerns} with open concerns, ${available.requests.open} open hospital requests${available.finance?', and budget balances are unavailable pending finance review':''}.

Try a workspace prompt below. Local responses are unverified and online model processing is paused.`, [AIX]);
  },

  /* The companion is intentionally limited to non-record, CareLink-bounded
     guidance. Facts, counts, patient lookups and status summaries remain in
     the deterministic, RBAC-aware engine above; the model sees no database
     context and cannot turn an unverified sentence into a record fact. */
  modelQuestionEligible(qRaw){
    const q=String(qRaw||'').toLowerCase();
    if(/caseload|how many|\bcount\b|which patient|patient need|open hospital|summari[sz]e|show .*record|latest visit|status of|\b(patient|beneficiary|household|referral|hospital|visit|pdca|clinical|diagnos|prescrib|medication|treatment)\b/.test(q)) return false;
    return /\b(research|explain|guidance|policy|procedure|how do|how can|help|draft|wording|carelink)\b/.test(q);
  },

  async ask(user, qRaw, view, baseline=null){
    const fallback=baseline||this.answer(user,qRaw);
    if(!this.modelQuestionEligible(qRaw)) return fallback;
    const profile=this.profileFor(user,view||((typeof APPX!=='undefined' && APPX.view)||''));
    const local=AI_SCOPE.localPage()
      ? await this.localCompanion(user,'carelink_help',qRaw,profile)
      : await this.remotePcAgent(user,'carelink_help',qRaw,profile);
    if(!local.ok) return fallback;
    const remote=!AI_SCOPE.localPage();
    return {
      text:`**${remote?'Approved PC model':'Local model'} draft — not independently verified**\n\n${local.text}\n\n_This response used only the non-record question and your server-verified role/county/area label. It did not read or change CareLink records, and it is not live web research. Verify against approved CareLink policies and authorised sources before acting._`,
      evidence:[remote?'Encrypted outbound PC agent':'Local device model'], sources:[remote?'CareLink remote AI transport':'local companion'], at:todayISO(), draft:true,
      specialist:profile.title, model:remote?'approved PC agent':'local companion', localOnly:!remote
    };
  }

};
