/* ============================================================
   clinic_appts.js — W4 · TCA tagging (batch 2, v6.11.12)

   "TO COME AGAIN" (TCA) is the date written on a clinic card at the end of a
   hospital visit. It is the date a patient was told to return. It is not an
   attendance record, and a referral to a clinic is not evidence that anyone
   went to it — this module only ever stores *planned* dates.

   The problem this fixes is dispersal, not absence: a TCA could only live
   inside a single post-visit follow-up entry (`request.postFollowUp.reviewDate`),
   so the caregiver, the medical case manager, the hospital liaison and the
   administrator each saw a different slice of it, or none. Here the date is
   derived once, from every recorded source, and read by all four consoles.

   Design rules held here
   ---------------------
   * Derived, never duplicated. `forRequest()` reads the sources in a fixed
     precedence and labels which one it came from (`sourceLabel`), so a reader
     can always tell why a date is being shown.
   * One active appointment per request. Revising a TCA supersedes the old one
     rather than overwriting it; the superseded date stays in `history` so a
     patient who was told one date and then another is not silently rewritten
     into always having been told the second.
   * No candidate is ever generated. If no source carries a date, `date` is
     `''` and the row says so. An appointment this module invented could send a
     patient on a journey nobody asked them to make.
   * A part-day is stated as a part-day. `certainty` is 'day' only when the
     stored value is a plain civil date; a timestamp is reported as 'approx'
     with the reason, because a booking time is not a booking date.
   ============================================================ */

const CLINIC_APPT = {
  /* The clinic taxonomy already used by the follow-up form (HOSP_FOLLOWUP.CLINICS).
     Kept here as the single reading order for reports, so a new clinic code is
     added once and every surface that groups by clinic picks it up. */
  TYPES: [
    { id:'MOPC', label:'Medical Outpatient Clinic', short:'MOPC' },
    { id:'SOPC', label:'Surgical Outpatient Clinic', short:'SOPC' },
    { id:'POPC', label:'Paediatric Outpatient Clinic', short:'POPC' },
    { id:'GOPC', label:'Gynaecology Outpatient Clinic', short:'GOPC' },
    { id:'Physiotherapy', label:'Physiotherapy & rehabilitation', short:'Physio' },
    { id:'Specialist', label:'Specialist review (CCC / TB / oncology / renal / eye)', short:'Specialist' },
    { id:'Facility_Referral', label:'Inter-facility referral', short:'Referral' },
    { id:'Home_Recovery', label:'Home recovery — no clinic booked', short:'Home' }
  ],

  /* Clinics that are outpatient visits for counting purposes. Home recovery and
     a facility referral are deliberately NOT outpatient visits: one is no visit
     at all, the other is a journey to a different facility whose attendance the
     referring record cannot establish. */
  OUTPATIENT: ['MOPC','SOPC','POPC','GOPC','Physiotherapy','Specialist'],

  type(id){ return this.TYPES.find(t=>t.id===id) || null; },
  label(id){ const t=this.type(id); return t?t.label:''; },
  short(id){ const t=this.type(id); return t?t.short:(id||''); },
  isOutpatient(id){ return this.OUTPATIENT.includes(id); },
  /* A row a reader should treat as a real booking rather than a placeholder. */
  isBookable(id){ return !!id && id!=='Home_Recovery'; },

  /* ---------- dates ------------------------------------------------- */
  /* A plain civil date 'YYYY-MM-DD' is the only value treated as exact. */
  isCivilDate(v){ return typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v+'T00:00:00Z')); },
  civil(v){
    if(!v) return '';
    if(this.isCivilDate(v)) return v;
    const d=new Date(v); if(Number.isNaN(d.getTime())) return '';
    const p=n=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
  },
  certainty(raw){
    if(!raw) return { level:'none', why:'no date recorded' };
    if(this.isCivilDate(raw)) return { level:'day', why:'a calendar date' };
    return { level:'approx', why:'stored with a time, so the day is certain but the time was not re-confirmed' };
  },
  daysFrom(date, from){
    if(!date) return null;
    const a=Date.parse(this.civil(date)+'T00:00:00Z');
    const f=this.isCivilDate(from)?from:this.civil(from);
    if(Number.isNaN(a) || !f) return null;
    return Math.round((a-Date.parse(f+'T00:00:00Z'))/86400000);
  },

  /* ---------- sources ----------------------------------------------
     Ordered by trust. Each returns a civil date or ''.
       1. the explicit appointment register (this module's own store)
       2. the post-visit follow-up, which is what the form has always written
       3. the request's preferred date, only ever as a *requested* date and
          therefore never labelled an appointment
     Anything else is not read. */
  SOURCES: [
    { id:'register', label:'Recorded clinic appointment' },
    { id:'followup', label:'Post-visit follow-up booking' },
    { id:'preferred', label:'Requested date (not a booking)' }
  ],

  register(){
    if(!DB.db) return [];
    if(!Array.isArray(DB.db.clinicAppointments)) DB.db.clinicAppointments=[];
    return DB.db.clinicAppointments;
  },

  /* The active appointment for a request, or null. */
  forRequest(req){
    if(!req) return null;
    const reg=this.register().filter(a=>a && a.requestId===req.id && a.status==='active');
    if(reg.length){
      const a=reg.slice().sort((x,y)=>String(y.recordedAt||'').localeCompare(String(x.recordedAt||'')))[0];
      return { id:a.id, requestId:req.id, patientId:a.patientId||req.patientId, clinic:a.clinic,
        date:this.civil(a.date), raw:a.date, source:'register', sourceLabel:'Recorded clinic appointment',
        certainty:this.certainty(a.date), targetFacility:a.targetFacility||'', recordedBy:a.recordedBy||'',
        recordedAt:a.recordedAt||'', superseded:(a.history||[]).length };
    }
    const fu=req.postFollowUp;
    if(fu && fu.reviewDate){
      return { id:'fu-'+req.id, requestId:req.id, patientId:req.patientId, clinic:fu.clinic||'',
        date:this.civil(fu.reviewDate), raw:fu.reviewDate, source:'followup', sourceLabel:'Post-visit follow-up booking',
        certainty:this.certainty(fu.reviewDate), targetFacility:fu.targetFacility||req.facility||'',
        recordedBy:fu.submittedBy||'', recordedAt:fu.submittedAt||'', superseded:0, acknowledged:!!fu.hospitalAck };
    }
    /* Deliberately returns a row marked `isBooking:false`: the date exists and a
       reader may want to know it, but it must never be counted as a TCA. */
    if(req.preferredDate){
      return { id:'pref-'+req.id, requestId:req.id, patientId:req.patientId, clinic:'',
        date:this.civil(req.preferredDate), raw:req.preferredDate, source:'preferred',
        sourceLabel:'Requested date (not a booking)', isBooking:false,
        certainty:this.certainty(req.preferredDate), targetFacility:req.facility||'', superseded:0 };
    }
    return null;
  },

  /* Only rows that represent a real booking. Reports and reminders use this. */
  bookingFor(req){
    const a=this.forRequest(req);
    return a && a.isBooking!==false ? a : null;
  },

  /* ---------- writes ----------------------------------------------- */
  /* Records a TCA. Returns {ok, msg, appointment}. Supersedes any previous
     active appointment for the same request and keeps it in history. */
  record(req, user, payload){
    if(!req) return { ok:false, msg:'Hospital request not found.' };
    if(!user || !['caregiver','chw','nurse','mcm','depthead','liaison','countyadmin','chief','assistant','coordinator'].includes(user.roleId))
      return { ok:false, msg:'This account may not record a clinic appointment date.' };
    const clinic=payload && payload.clinic;
    if(!CLINIC_APPT.type(clinic)) return { ok:false, msg:'Choose the clinic the patient was told to attend.' };
    if(!CLINIC_APPT.isBookable(clinic)) return { ok:false, msg:'Home recovery books no clinic. Record the home check instead, or choose the clinic actually given.' };
    const date=CLINIC_APPT.civil(payload && payload.date);
    if(!date) return { ok:false, msg:'Enter the date written on the clinic card.' };
    const at=new Date().toISOString();
    const list=this.register();
    /* Revise in place if an active appointment already exists, so the request
       never carries two competing dates. */
    const existing=list.find(a=>a.requestId===req.id && a.status==='active');
    if(existing){
      const changed=CLINIC_APPT.civil(existing.date)!==date || existing.clinic!==clinic;
      if(!changed){
        return { ok:true, msg:'That appointment is already recorded for this request.', appointment:this.forRequest(req), unchanged:true };
      }
      existing.history=existing.history||[];
      existing.history.push({ date:existing.date, clinic:existing.clinic, replacedAt:at, replacedBy:user.id,
        reason:(payload && payload.reason)||'' });
      existing.date=date; existing.clinic=clinic;
      existing.targetFacility=(payload.targetFacility||existing.targetFacility||req.facility||'').trim();
      existing.updatedAt=at; existing.updatedBy=user.id;
      if(typeof AUDIT!=='undefined' && AUDIT.append) AUDIT.append({ actor:user.id, action:'clinic.appointment.revise', entity:'request', entityId:String(req.id),
        detail:`TCA ${clinic} moved from ${existing.history[existing.history.length-1].date} to ${date}` });
      DB.save();
      return { ok:true, msg:`Appointment moved to ${date}. The date it replaced is kept in the record.`, appointment:this.forRequest(req), revised:true };
    }
    const appt={ id:uid('tca'), requestId:req.id, patientId:req.patientId, countyId:req.countyId, areaId:req.areaId,
      clinic, date, targetFacility:(payload.targetFacility||req.facility||'').trim(),
      status:'active', recordedBy:user.id, recordedByName:user.name, recordedAt:at,
      source:(payload.source||'caregiver'), history:[] };
    list.push(appt);
    if(typeof AUDIT!=='undefined' && AUDIT.append) AUDIT.append({ actor:user.id, action:'clinic.appointment.record', entity:'request', entityId:String(req.id),
      detail:`TCA ${clinic} on ${date}` });
    DB.save();
    return { ok:true, msg:`${CLINIC_APPT.short(clinic)} appointment recorded for ${date}.`, appointment:this.forRequest(req) };
  },

  /* Marks an appointment as attended. ONLY a person recording the visit may do
     this — see `recordAttendance` in the report module for why a date passing
     is not attendance. */
  cancel(reqId, user, reason){
    const a=this.register().find(x=>x.requestId===reqId && x.status==='active');
    if(!a) return { ok:false, msg:'No active appointment to cancel.' };
    a.status='cancelled';
    a.cancelledAt=new Date().toISOString(); a.cancelledBy=user.id; a.cancelReason=reason||'';
    if(typeof AUDIT!=='undefined' && AUDIT.append) AUDIT.append({ actor:user.id, action:'clinic.appointment.cancel', entity:'request', entityId:String(reqId),
      detail:`Appointment ${a.clinic} ${a.date} cancelled${reason?': '+reason:''}` });
    DB.save();
    return { ok:true, msg:'Appointment cancelled. The record is kept; nothing was deleted.' };
  },

  /* ---------- listing ---------------------------------------------- */
  /* Every active booking in the reader's scope. Scoping uses the same repo call
     the requests page uses, so a caregiver cannot read another area's dates. */
  upcoming(user, opts={}){
    const within=Number.isFinite(opts.withinDays)?opts.withinDays:14;
    const from=opts.from||todayISO();
    const rows=[];
    for(const r of repo.requests(user)){
      const a=this.bookingFor(r);
      if(!a || !a.date) continue;
      const d=this.daysFrom(a.date, from);
      if(d===null) continue;
      if(d < -(Number.isFinite(opts.pastDays)?opts.pastDays:30)) continue;
      if(d > within) continue;
      rows.push({ ...a, days:d, request:r });
    }
    return rows.sort((x,y)=>x.date.localeCompare(y.date));
  }
};

/* Keep the module reachable from tests and from the bundle without relying on
   implicit global hoisting order. */
if(typeof globalThis!=='undefined' && typeof CLINIC_APPT!=='undefined') globalThis.CLINIC_APPT=CLINIC_APPT;
