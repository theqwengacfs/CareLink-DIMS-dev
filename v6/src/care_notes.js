/* ============================================================
   care_notes.js — W11 · caregiver notes on the ministry-area register
   (batch 3, v6.11.13)

   A caregiver sees something in a home that no form asks for: the grandmother
   who has stopped cooking, the road that floods, the neighbour who is willing
   to escort. Today that observation lives in a WhatsApp message. This module
   gives it a home next to the patient, on the register, timestamped and
   attributed.

   What a note is
   --------------
   * **Attributed, not anonymous.** Every note carries the account that wrote
     it and the time it was written. Editing is not offered: a correction is a
     new note that says what it corrects, because a note that silently changes
     is worthless as a record of what someone observed.
   * **Per patient and per cycle.** A note is filed against the support cycle
     it was written in, so next cycle's team does not inherit last cycle's
     circumstances as though they were current.
   * **Visible to the care team, not the public.** Reads go through the same
     patient-scope check as the record itself: a caregiver outside the area
     cannot read another area's notes.
   * **Not a clinical decision.** A note is an observation. It cannot change a
     status, close a review or discharge anyone, and this module offers no
     action that would.
   ============================================================ */

const CARE_NOTES = {
  /* Categories exist so a supervisor can find "safeguarding" without reading
     everything, and so a safeguarding note is visibly distinguished rather
     than being one more paragraph. */
  KINDS: [
    { id:'observation', label:'Household observation', tone:'neutral' },
    { id:'barrier',     label:'Barrier to care',       tone:'warn' },
    { id:'safeguarding',label:'Safeguarding concern',  tone:'crit' },
    { id:'handover',    label:'Handover for next visit',tone:'info' }
  ],

  kind(id){ return this.KINDS.find(k=>k.id===id) || this.KINDS[0]; },

  store(){
    if(!DB.db) return [];
    if(!Array.isArray(DB.db.careNotes)) DB.db.careNotes=[];
    return DB.db.careNotes;
  },

  /* The cycle a note belongs to, using the same rule the rest of the system
     uses so a note is filed where its patient actually is. */
  cycleFor(p){
    try{
      if(typeof CARE_RULES!=='undefined' && CARE_RULES.cycleId) return CARE_RULES.cycleId(p);
    }catch(e){}
    return p ? (p.careCycleId || '') : '';
  },

  mayWrite(user, p){
    if(!user || !p) return false;
    if(!['caregiver','chw','coordinator','nurse','mcm','depthead','assistant','countyadmin','chief'].includes(user.roleId)) return false;
    try{ return RBAC.patientVisible(user, p); }catch(e){ return false; }
  },

  add(p, user, payload){
    if(!p) return { ok:false, msg:'Patient not found.' };
    if(!this.mayWrite(user, p)) return { ok:false, msg:'This account may not write a note on that patient.' };
    const body = String((payload && payload.body) || '').trim();
    if(body.length < 8) return { ok:false, msg:'Write at least a short sentence. A note of three words helps nobody who visits next.' };
    const kind = this.kind(payload && payload.kind).id;
    const note = {
      id: uid('note'),
      patientId: p.id, countyId: p.countyId, areaId: p.areaId,
      cycleId: this.cycleFor(p),
      kind,
      body,
      /* Optional link back to the visit the note came from, if any. */
      visitId: (payload && payload.visitId) || '',
      by: user.id, byName: user.name, byRole: user.roleId,
      at: new Date().toISOString(),
      corrects: (payload && payload.corrects) || '',
      demo: false
    };
    this.store().push(note);
    if(typeof AUDIT!=='undefined' && AUDIT.append)
      AUDIT.append({ actor:user.id, action:'care.note.add', entity:'patient', entityId:String(p.id),
        detail:`${this.kind(kind).label}: ${body.slice(0,120)}` });
    DB.save();
    return { ok:true, msg:'Note saved against this patient and this cycle.', note };
  },

  /* Notes for one patient, newest first. `cycle` narrows to the current cycle
     when the caller wants "what this team needs to know now". */
  forPatient(p, opts={}){
    if(!p) return [];
    let rows = this.store().filter(n => n.patientId === p.id);
    if(opts.cycle) rows = rows.filter(n => n.cycleId === (opts.cycle === 'current' ? this.cycleFor(p) : opts.cycle));
    if(opts.currentCycleOnly) rows = rows.filter(n => n.cycleId === this.cycleFor(p));
    return rows.slice().sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));
  },

  /* The most recent note per patient across the reader's register — what a
     list column shows so a supervisor can see, at a glance, which households
     have a live barrier or safeguarding concern. */
  latestByPatient(user){
    const ps = (typeof repo!=='undefined' && repo.patientList) ? repo.patientList(user) : [];
    const map = new Map();
    for(const n of this.store()){
      const prev = map.get(n.patientId);
      if(!prev || String(n.at||'') > String(prev.at||'')) map.set(n.patientId, n);
    }
    const out = new Map();
    ps.forEach(p => { const n = map.get(p.id); if(n) out.set(p.id, n); });
    return out;
  },

  /* Safeguarding notes are surfaced together, because one that is only visible
     by opening a patient record is not a safeguard. */
  safeguarding(user, days=30){
    const ps = new Set(((typeof repo!=='undefined' && repo.patientList) ? repo.patientList(user) : []).map(p=>p.id));
    const since = Date.now() - Math.max(1,days)*86400000;
    return this.store()
      .filter(n => n.kind==='safeguarding' && ps.has(n.patientId) && Date.parse(n.at||'') >= since)
      .sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));
  },

  countFor(p){ return p ? this.store().filter(n=>n.patientId===p.id).length : 0; },

  /* ---------- rendering ------------------------------------------- */
  panel(p, user){
    if(!p) return '';
    const rows = this.forPatient(p);
    const current = this.cycleFor(p);
    const may = this.mayWrite(user, p);
    const modal = may ? `<button class="btn btn-sm btn-primary" data-act="open-note" data-id="${esc(p.id)}">${ic('plus',14)} Add note</button>` : '';
    return card('Caregiver notes',
      table([
        { label:'Kind', render:n=>{
            const k=this.kind(n.kind);
            const cls = k.tone==='crit'?'b-crit':k.tone==='warn'?'b-warn':k.tone==='info'?'b-info':'b-neutral';
            return badge(k.label, cls, false);
          }},
        { label:'What was observed', render:n=>`<div class="small">${esc(n.body)}</div>
            ${n.corrects?`<div class="xs muted">Corrects an earlier note: ${esc(n.corrects)}</div>`:''}` },
        { label:'Who & when', render:n=>`<div class="small">${esc(String(n.byName||n.by||'').replace(/^Demo - /,''))}</div>
            <div class="xs muted">${fmtDateTime(n.at)}</div>` },
        { label:'Cycle', render:n=>`<span class="xs ${n.cycleId===current?'bold':''}">${n.cycleId===current?'This cycle':esc(n.cycleId||'—')}</span>` }
      ], rows.slice(0,12), {
        emptyMsg:'No note has been written on this record yet. A note is optional and is never required to save a visit.'
      }),
      { sub:`Attributed observations only. ${rows.length?`${num(rows.length)} note${rows.length===1?'':'s'} on this record.`:'Nothing here is generated.'}`,
        actions:modal,
        foot:`<span class="xs muted">${ic('lock',13)} Notes are readable only by accounts that can already see this patient. A note is an observation — it cannot change a status, close a review or discharge anyone.</span>` });
  },

  openModal(patientId){
    const p = (DB.db.patients||[]).find(x=>x.id===patientId);
    if(!p) return toast('Patient not found','','err');
    /* The add-a-note form prints the patient's name and CareLink code in its
       header. It took a bare patient id, so any caller could open it for any
       record - and did, for accounts that can open none of them. A note is also
       a write, so the gate is the write gate this module already defines, not
       merely the identity predicate. Leak 35. */
    if(!this.mayWrite(AUTH.user, p)){
      AUDIT.deny(AUTH.user,'care.note.write',{patientId:p.id},'note form outside authority');
      return toast('Access denied','You may not write a note on this patient. The attempt has been recorded.','err');
    }
    openModal({ title:'Add a caregiver note',
      body:`<form data-form="care-note" data-id="${esc(p.id)}">
        ${alertBox('info', `${esc(p.name)} · ${esc(p.code)}`,
          '<span class="small">Write what you actually saw. A note is attributed to you and cannot be edited later; to correct one, add a second note and say what it corrects.</span>')}
        <div class="form-row" style="margin-top:12px">
          <div class="fg"><label>What kind of note is this? *</label>
            <select name="kind" required>
              ${this.KINDS.map(k=>`<option value="${k.id}">${esc(k.label)}</option>`).join('')}
            </select></div>
        </div>
        <div class="fg"><label>What did you observe? *</label>
          <textarea name="body" rows="4" required placeholder="e.g. Grandmother is no longer cooking; the 8-year-old is preparing meals alone. Neighbour agrees to escort to clinic on Tuesday."></textarea></div>
        <div class="fg"><label>Does this correct an earlier note? (optional)</label>
          <input name="corrects" placeholder="Say which note and what was wrong with it"></div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${ic('check',14)} Save note</button>
        </div>
      </form>` });
  },

  /* ---------- the register column --------------------------------- */
  /* A note body is free text written by a caregiver about a person. It is not
     a field with a known shape: it says "she missed the ART refill again, spoke
     to her mother", which identifies the patient and describes her care even
     though the body never contains the recorded name. That is why a detector
     scanning for names passed this column while the register printed the note
     to an account that could open no record at all. Leak 28.
     The note stays visible to a reader who may open the record. A reader who
     may only count rows sees that a note exists and is told why it is not
     shown - a blank cell would read as "no note", which is a different and
     false statement. */
  registerCell(p, latest, user){
    const n = latest && latest.get ? latest.get(p.id) : null;
    if(!n) return '<span class="muted xs">—</span>';
    if(typeof user!=='undefined' && user && typeof donorMayNamePatient==='function' && !donorMayNamePatient(user,p)){
      return `<div class="xs"><span class="badge b-neutral nodot">Note on file</span></div>
        <div class="xs muted">Withheld with identity</div>
        <div class="xs muted">${fmtDate(n.at)}</div>`;
    }
    const k = this.kind(n.kind);
    const cls = k.tone==='crit'?'b-crit':k.tone==='warn'?'b-warn':k.tone==='info'?'b-info':'b-neutral';
    return `<div class="xs">${badge(k.label, cls, false)}</div>
      <div class="xs muted" style="display:block;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
        title="${esc(n.body)}">${esc(String(n.body).slice(0,72))}${String(n.body).length>72?'…':''}</div>
      <div class="xs muted">${fmtDate(n.at)}</div>`;
  }
};

if(typeof globalThis!=='undefined' && typeof CARE_NOTES!=='undefined') globalThis.CARE_NOTES=CARE_NOTES;
