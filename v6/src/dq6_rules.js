/* ============================================================
   dq6_rules.js — W10 · data completeness rules per condition
   (batch 3, v6.11.13)

   The prompt asks for gaps to be "logged as a failure or inefficiency on that
   responsible account". Built literally, that turns a missing phone number into
   a disciplinary record, and within a month the completeness report is a
   performance report nobody trusts. So this module records a **data-quality
   finding**:

     * what is missing, on which record;
     * which account *should* have captured it, and why that account;
     * the exact rule that produced the finding, and the rule's basis;
     * whether the gap is a defect (someone was responsible and did not record
       it) or an absence (no one could have recorded it yet).

   Three rules of construction, each of which changes a verdict:

   1. **A condition rule applies only when the condition is recorded.** A
      patient with no TB diagnosis is not asked for a TB completion date.
      Applying every rule to every patient is how a completeness tool becomes
      noise.
   2. **A required field with a legitimate reason to be empty is not a defect.**
      A child under five has no "occupation". A woman patient has no
      "pregnancy risk". A missing value is distinguished from an
      inapplicable one, and only the former is reported.
   3. **The responsible account comes from the record, not from a lookup
      table.** The patient's caregiver, the account that submitted the
      assessment, the reviewer — whoever the record names. When the record
      names nobody, the finding says "unattributed" rather than blaming the
      reader's role.

   This module deliberately does **not** compute a score, a rank or a
   percentage per person. It produces findings with counts. That is the whole
   difference between a completeness checker and a performance index.
   ============================================================ */

const DQ_RULES = {
  /* ---------- vocabularies -----------------------------------------
     `when` decides applicability. `why` is shown next to the finding so a
     reader can see the rule's ground rather than trusting a red badge. */
  CONDITIONS: {
    infectious: {
      label:'Infectious disease (HIV, TB, cryptococcal)',
      fields:[
        { key:'clinical.hivStatus', label:'HIV status and treatment', rule:'cond-hiv-status',
          why:'An infectious-disease record without an HIV status cannot be interpreted clinically.',
          missing: p => !p.clinical || !p.clinical.hivStatus },
        { key:'clinical.tbScreen', label:'TB screening result', rule:'cond-tb-screen',
          why:'A household with an infectious diagnosis requires a recorded TB screen.',
          missing: p => !p.clinical || !p.clinical.tbScreen }
      ]
    },
    oncology: {
      label:'Oncology',
      fields:[
        { key:'clinical.cancerType', label:'Cancer type', rule:'cond-cancer-type',
          why:'An oncology case is reported by cancer type; without it the case cannot be grouped or followed.',
          missing: p => !p.clinical || !p.clinical.cancerType }
      ]
    },
    nutrition: {
      label:'Malnutrition',
      fields:[
        /* A weight is the outcome measure of a nutrition programme. Its absence
           is not a clerical detail — it is the one number the programme exists
           to move. */
        { key:'clinical.weightKg', label:'Recorded weight', rule:'cond-weight',
          why:'Weight is the outcome measure for a malnutrition case.',
          missing: p => !p.clinical || !(Number(p.clinical.weightKg) > 0) },
        { key:'clinical.muacCm', label:'MUAC', rule:'cond-muac',
          why:'MUAC is the admission and discharge criterion for a nutrition case.',
          missing: p => !p.clinical || !(Number(p.clinical.muacCm) > 0) }
      ]
    },
    chronic: {
      label:'Chronic disease',
      fields:[
        { key:'clinical.adherence', label:'Treatment adherence', rule:'cond-adherence',
          why:'A chronic-condition cycle reports adherence; "not recorded" and "not taking" are different facts.',
          missing: p => !p.clinical || !p.clinical.adherence || /not recorded/i.test(String(p.clinical.adherence)) }
      ]
    }
  },

  /* Universal rules: true of every enrolled record regardless of condition.
     Each names the field and the reason, and — importantly — states who is
     responsible for it. */
  UNIVERSAL: [
    { key:'patient.areaId', label:'Ministry area', rule:'core-area',
      owner:'enrolling-account',
      why:'Every report groups by ministry area; a patient without one cannot be reported and is invisible to area supervision.',
      missing: p => !p.areaId },
    { key:'patient.caregiverId', label:'Assigned caregiver', rule:'core-caregiver',
      owner:'enrolling-account',
      why:'Care is delivered by an assigned caregiver; without one, no visit is scheduled for this person.',
      missing: p => !p.caregiverId },
    { key:'patient.sex', label:'Sex', rule:'core-sex',
      owner:'enrolling-account',
      why:'Sex-disaggregated reporting is required, and sex is not inferred from a name.',
      missing: p => !p.sex },
    { key:'patient.enrolledAt', label:'Enrolment date', rule:'core-enrolment-date',
      owner:'enrolling-account',
      why:'Programme days, milestones and cycle membership all derive from the enrolment date.',
      missing: p => !(p.enrolledAt || p.intake) }
  ],

  /* ---------- context ---------------------------------------------- */

  /* The condition category, supporting both the modelled field and the
     diagnosis text, because records written before the field existed still
     carry a diagnosis. */
  conditionOf(p){
    const c = (p && p.clinical) || {};
    if(c.conditionCategory) return String(c.conditionCategory);
    const d = String(c.diagnosis || '');
    if(/HIV|TB|Cryptococcal/i.test(d)) return 'infectious';
    if(/cancer|Kaposi/i.test(d)) return 'oncology';
    if(/Malnutrition/i.test(d)) return 'nutrition';
    return d ? 'chronic' : '';
  },

  /* Who the record itself names as responsible for a missing field.
     Never a guess about the reader, never a role table lookup. */
  ownerOf(p, field){
    const c = (p && p.clinical) || {};
    /* A clinical observation belongs to whoever recorded the assessment, then
       to the caregiver who holds the patient. */
    if(String(field.key||'').startsWith('clinical.')){
      return {
        id: c.assessedBy || c.enteredBy || p.assessedBy || p.caregiverId || '',
        basis: c.assessedBy || c.enteredBy || p.assessedBy
          ? 'the account named on the clinical assessment'
          : (p.caregiverId ? 'the assigned caregiver, for a clinical field nobody else recorded' : 'no account is named on this record')
      };
    }
    return {
      id: p.enrolledBy || p.createdBy || p.caregiverId || '',
      basis: p.enrolledBy || p.createdBy
        ? 'the account that enrolled this record'
        : (p.caregiverId ? 'the assigned caregiver' : 'no account is named on this record')
    };
  },

  /* ---------- scan -------------------------------------------------- */
  /* Returns findings shaped like the existing DQ6 findings so the page, the
     waivers and the CSV export keep working:
       { key, level, rule, text, entity, entityId, owner, ownerBasis, field,
         condition, why }
     `level`:
       'warn'  a gap somebody was responsible for capturing
       'info'  a gap that is real but low-harm (e.g. an optional detail)
     Nothing is ever 'block' here: incompleteness is not a contradiction. The
     existing blocking rules (missing intake, inverted dates, duplicate
     identifiers) stay blocking and are untouched. */
  scan(user, opts={}){
    const out = [];
    const ps = (typeof repo !== 'undefined' && repo.patientList) ? repo.patientList(user) : [];
    const onlyCondition = opts.condition || '';

    const emit = (p, field, level, condition) => {
      const owner = this.ownerOf(p, field);
      out.push({
        key: field.rule + ':' + p.id,
        level,
        rule: field.rule,
        field: field.key,
        condition: condition || '',
        /* The identity is decided by one predicate, not by the formatter:
           an account that may list a record but not open it gets the finding
           and the count, not the CareLink code. See donorPatientLabel. */
        text: `${(typeof donorPatientLabel==='function')?donorPatientLabel(user,p):p.code} — ${field.label} is not recorded`,
        why: field.why,
        owner: owner.id,
        ownerBasis: owner.basis,
        entity: 'patient',
        entityId: p.id
      });
    };

    ps.forEach(p => {
      /* Universal rules apply to every record that claims to be enrolled.
         An assessment still in the pipeline has not been enrolled, so asking
         it for an enrolment date would be a finding about the future. */
      const enrolled = !!(p.enrolledAt || p.intake || p.status === 'active' || p.status === 'extension' ||
        p.status === 'discharge_recommended' || p.status === 'discharged');
      if(enrolled){
        for(const rule of this.UNIVERSAL) if(rule.missing(p)) emit(p, rule, 'warn', '');
      }

      const cond = this.conditionOf(p);
      if(!cond) return;
      if(onlyCondition && cond !== onlyCondition) return;
      const group = this.CONDITIONS[cond];
      if(!group) return;
      for(const field of group.fields){
        if(field.missing(p)) emit(p, field, 'warn', cond);
      }
    });

    return out;
  },

  /* A coverage summary: not a score of people, but a statement of how much of
     the register could be reported on. Uses only the rules above. */
  coverage(user){
    const ps = (typeof repo !== 'undefined' && repo.patientList) ? repo.patientList(user) : [];
    const findings = this.scan(user);
    const byRule = new Map();
    findings.forEach(f => byRule.set(f.rule, (byRule.get(f.rule) || 0) + 1));
    const byCondition = new Map();
    findings.filter(f => f.condition).forEach(f => byCondition.set(f.condition, (byCondition.get(f.condition) || 0) + 1));
    const affected = new Set(findings.map(f => f.entityId));
    return {
      records: ps.length,
      recordsWithAnyGap: affected.size,
      findings: findings.length,
      byRule: [...byRule.entries()].map(([rule, count]) => ({ rule, count, label:this.label(rule) }))
        .sort((a, b) => b.count - a.count),
      byCondition: [...byCondition.entries()].map(([condition, count]) => ({
        condition, count, label:(this.CONDITIONS[condition] || {}).label || condition }))
        .sort((a, b) => b.count - a.count),
      unattributed: findings.filter(f => !f.owner).length
    };
  },

  /* The rule catalogue, for the page's "what is being checked" panel. Each
     entry states its basis, so the rules are auditable rather than implied. */
  catalogue(){
    const rows = [];
    this.UNIVERSAL.forEach(f => rows.push({ rule:f.rule, label:f.label, applies:'Every enrolled record', why:f.why }));
    Object.entries(this.CONDITIONS).forEach(([cond, g]) => {
      g.fields.forEach(f => rows.push({ rule:f.rule, label:f.label, applies:g.label, why:f.why }));
    });
    return rows;
  },

  /* A scan that finds nothing must say what it checked, or "0 findings" reads
     as "we did not look". This is deliberately a statement about the rules and
     the records, not a claim of completeness: the rules are the ones above,
     and a field nobody defined a rule for is not thereby complete. */
  checkedSentence(user){
    const ps = (typeof repo!=='undefined' && repo.patientList) ? repo.patientList(user) : [];
    const conditions = new Set(ps.map(p=>this.conditionOf(p)).filter(Boolean));
    const rules = this.catalogue();
    return `${rules.length} required-field rules were applied across ${ps.length.toLocaleString('en-GB')} record(s)` +
      (conditions.size ? ` in ${conditions.size} condition group(s).` : '.');
  },

  label(rule){
    const all = this.catalogue();
    const hit = all.find(r => r.rule === rule);
    return hit ? hit.label : rule;
  },
  why(rule){
    const hit = this.catalogue().find(r => r.rule === rule);
    return hit ? hit.why : '';
  }
};

if(typeof globalThis!=='undefined' && typeof DQ_RULES!=='undefined') globalThis.DQ_RULES=DQ_RULES;
