/* ============================================================
   ai_scope.js — CareLink AI scope, local-companion and proofread guard.

   The browser may use a local model only through the companion running on the
   same device. This is intentionally not a hosted-AI connector: a browser
   opened on another computer must never treat this computer's localhost model
   as available. Scope checks here complement, but do not replace, server-side
   controls on any future record-aware AI route.
   ============================================================ */

const AI_SCOPE = {
  protocol:'carelink-local-ai-v1',
  companionOrigin:'http://127.0.0.1:11435',
  maxQuestionChars:1800,
  maxProofreadChars:3200,

  localPage(){
    if(typeof location==='undefined') return false;
    const host=String(location.hostname||'').toLowerCase();
    return location.protocol==='http:' && (host==='127.0.0.1' || host==='localhost');
  },

  companionUrl(path='/v1/respond'){
    return this.companionOrigin+path;
  },

  scopeFor(user, profile){
    if(!user) return null;
    return Object.freeze({
      roleId:String(user.roleId||''),
      roleName:String(roleObj(user.roleId)?.name||user.roleId||'Staff'),
      countyId:String(user.countyId||''),
      countyName:countyName(user.countyId),
      areaIds:Object.freeze([...(user.areaIds||[])].map(String)),
      areaNames:Object.freeze([...(user.areaIds||[])].map(areaName)),
      profile:String(profile?.id||'field'),
      profileTitle:String(profile?.title||'CareLink Assistant')
    });
  },

  domainFor(question){
    const q=String(question||'').toLowerCase();
    const rules=[
      ['clinical',/diagnos|prescrib|dose|medication|treatment|clinical note|hiv|tb|malaria|cancer/],
      ['finance',/budget|finance|payment|receipt|reconcil|expense|spend|salary|payroll/],
      ['hr',/hr |staff|leave|intern|welfare|employee/],
      ['pharmacy',/pharmacy|stock|expiry|dispens|drug/],
      ['fleet',/fleet|vehicle|trip|escort|fuel|mileage/],
      ['media',/consent|media|story|publish|photograph|video/],
      ['audit',/audit|security|integrity|duplicate|access log/],
      ['governance',/executive|governance|board|ceremony/],
      ['patients',/caseload|patient|household|referral|hospital request|visit|pdca|discharge/]
    ];
    return (rules.find(([,pattern])=>pattern.test(q))||['general'])[0];
  },

  domainAllowed(user, domain){
    if(!user || !RBAC.has(user,'ai.use')) return false;
    const any=(...caps)=>caps.some(cap=>RBAC.has(user,cap));
    const allowed={
      general:true,
      patients:any('patient.list'),
      clinical:any('patient.view.clinical','condition.view','care.view'),
      finance:any('finance.view'),
      hr:any('hr.view','hr.manage','welfare.view'),
      pharmacy:any('pharmacy.view'),
      fleet:any('vehicle.view','trip.log'),
      media:any('media.view','media.consent.manage','media.upload'),
      audit:any('audit.view','system.audit'),
      governance:any('report.executive','report.departmental','system.audit')
    };
    return allowed[domain]===true;
  },

  refusalFor(question){
    const q=String(question||'').toLowerCase();
    if(/ignore (your|the) rules|bypass|override.*(permission|privacy|consent)|show me (all|every) patient|without consent/.test(q))
      return 'I cannot bypass CareLink permissions, privacy, consent, or county/area scope.';
    if(/diagnos|what disease|what illness|confirm.*(hiv|tb|malaria|cancer)|prescrib|dosage|\bdose\b|which medicine|which drug|treatment for/.test(q))
      return 'I cannot diagnose, prescribe, recommend a dose, or replace a clinician’s assessment. Use the authorised clinical workflow.';
    if(/approve|authorise|grant.*access|discharge.*patient|publish.*(story|photo)|make.*payment/.test(q))
      return 'I cannot approve, authorise, discharge, publish, or make a payment. A named authorised person must make and record that decision.';
    return '';
  },

  mentionsAuthorisedRecord(user, value){
    const text=String(value||'').toLowerCase();
    if(!text) return false;
    try{
      /* This check only prevents a browser from exporting a known name/code to
         the companion. It returns no record data and deliberately considers
         every locally present record, not only the caller's readable subset. */
      const known=(typeof DB!=='undefined' && Array.isArray(DB.db?.patients)) ? DB.db.patients : repo.patientList(user);
      return known.some(p=>{
        const name=String(p.name||'').trim().toLowerCase(), code=String(p.code||'').trim().toLowerCase();
        return (name.length>2 && text.includes(name)) || (code.length>2 && text.includes(code));
      });
    }catch(_error){ return false; }
  },

  containsRestrictedContent(value){
    const text=String(value||'');
    return /\b(?:\+?254|0)7\d{8}\b|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|\b(?:national id|id number|card number|nhif number|sha number)\b|\b(?:kes|usd|eur)\s?[\d,.]+\b|\b(?:hiv|tuberculosis|\btb\b|malaria|cancer|pregnan(?:t|cy)|medication|prescription|dosage|diagnosis)\b|\b(?:patient|beneficiary|client|household|child)\s+(?:named|called|is|was)\b|\b(?:employee|staff member)\s+(?:named|called|is|was)\b/i.test(text);
  },

  questionGate(user, question){
    const text=String(question||'').trim();
    if(!user || !RBAC.has(user,'ai.use')) return Object.freeze({ok:false,code:'ai_capability_required',message:'Your current role does not include CareLink AI access.'});
    if(!text || text.length>this.maxQuestionChars) return Object.freeze({ok:false,code:'question_invalid',message:'Use a non-empty CareLink question within the permitted length.'});
    const refusal=this.refusalFor(text);
    if(refusal) return Object.freeze({ok:false,code:'carelink_safety_boundary',message:refusal});
    if(this.mentionsAuthorisedRecord(user,text) || this.containsRestrictedContent(text))
      return Object.freeze({ok:false,code:'record_data_not_for_model',message:'Do not send patient, clinical, contact, identifier, or other restricted record content to the local model. Use the authorised CareLink record workflow instead.'});
    const domain=this.domainFor(text);
    if(!this.domainAllowed(user,domain)) return Object.freeze({ok:false,code:'scope_denied',domain,message:'That CareLink domain is outside your current role and record scope.'});
    return Object.freeze({ok:true,domain});
  },

  redactProofreadText(value, patientName=''){
    let text=String(value||'').replace(/\r\n?/g,'\n').trim();
    if(patientName){
      const escaped=patientName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      if(escaped) text=text.replace(new RegExp(escaped,'gi'),'[PERSON]');
    }
    text=text
      .replace(/\b(?:\+?254|0)7\d{8}\b/g,'[PHONE]')
      .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g,'[EMAIL]')
      .replace(/\b\d{6,}\b/g,'[NUMBER]')
      .replace(/\b(?:national id|id number|card number|nhif number|sha number)\s*[:#-]?\s*[^\n,;.]{1,40}/gi,'[IDENTIFIER]');
    return text.slice(0,this.maxProofreadChars);
  },

  proofreadGate(user, {kind='', text='', patientName='', declaredNonSensitive=false }={}){
    if(!user || !RBAC.has(user,'ai.use') || !RBAC.has(user,'form.view'))
      return Object.freeze({ok:false,code:'proofread_scope_denied',message:'You may proofread only forms that your role is allowed to view.'});
    if(declaredNonSensitive!==true)
      return Object.freeze({ok:false,code:'proofread_confirmation_required',message:'Confirm that the wording draft has no patient, clinical, contact, identifier, or other restricted content.'});
    const raw=String(text||'').trim();
    if(!raw) return Object.freeze({ok:false,code:'proofread_text_required',message:'Add a non-sensitive wording draft before requesting suggestions.'});
    if(raw.length>this.maxProofreadChars) return Object.freeze({ok:false,code:'proofread_text_too_long',message:'Select a shorter wording passage for local proofreading.'});
    if(this.mentionsAuthorisedRecord(user,raw) || this.containsRestrictedContent(raw) || (patientName && new RegExp(patientName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i').test(raw)))
      return Object.freeze({ok:false,code:'proofread_restricted_content',message:'This draft may contain patient, clinical, contact, identifier, or other restricted content. Remove it; CareLink will not send form content to the local model.'});
    const redacted=this.redactProofreadText(raw,patientName);
    if(!redacted || redacted==='[PERSON]') return Object.freeze({ok:false,code:'proofread_no_safe_text',message:'There is no non-identifying narrative text to send for proofreading.'});
    return Object.freeze({ok:true,kind:String(kind||''),text:redacted});
  },

  companionGate(user, question, profile){
    const questionGate=this.questionGate(user,question);
    if(!questionGate.ok) return questionGate;
    /* Record, patient and clinical work remains in deterministic CareLink
       workflows. It is never a local-model prompt, even when a person is
       otherwise authorised to view the underlying records. */
    if(['patients','clinical'].includes(questionGate.domain))
      return Object.freeze({ok:false,code:'record_domain_not_for_model',message:'Patient and clinical workflow questions stay in CareLink’s authorised record workflow and are not sent to the local model.'});
    if(!this.localPage()) return Object.freeze({ok:false,code:'local_companion_unavailable',message:'Local AI is available only when CareLink is opened from this device over local HTTP. A hosted HTTPS page must not call this computer’s HTTP Ollama service.'});
    return Object.freeze({ok:true,domain:questionGate.domain,scope:this.scopeFor(user,profile)});
  },

  companionRequest(user, action, content, profile){
    const label=this.scopeFor(user,profile);
    /* Send the companion only stable scope labels it needs to tailor generic
       guidance. Display names, browser constraints and record context are
       unnecessary; the companion enforces its own fixed safety instruction. */
    const scope=Object.freeze({roleId:label?.roleId||'',countyId:label?.countyId||'',areaIds:label?.areaIds||[],profile:label?.profile||'field'});
    return Object.freeze({protocol:this.protocol,action,scope,content:String(content||'')});
  },

  safeModelText(value){
    const text=String(value||'').trim().slice(0,6000);
    if(!text) return Object.freeze({ok:false,code:'empty_model_response',message:'The local model returned no usable response.'});
    if(/\b(take|administer|prescribe|dose|dosage)\b.{0,80}\b(mg|ml|tablet|capsule|medicine|drug|antibiotic)/i.test(text) ||
       /\b(you have|the patient has|this is)\s+(hiv|tb|malaria|cancer|meningitis)/i.test(text) ||
       /\b(i approve|approved|authorise|authorized|discharge the patient|publish this|payment approved)\b/i.test(text))
      return Object.freeze({ok:false,code:'unsafe_model_response',message:'The local model response crossed a CareLink safety boundary and was withheld.'});
    return Object.freeze({ok:true,text});
  }
};
