/* ============================================================
   clinic_appts_ui.js — W4 + W5 · appointment register and reminders
   (batch 2, v6.11.12)

   W4 asked for the TCA date to be visible, in the same form, to the admin, the
   medical case manager, the hospital liaison and the caregiver. All four reach
   the Hospital requests page and all four have a role console, so the date is
   rendered by two helpers used by every one of them — one panel for the page,
   one strip for the console — instead of four copies that drift.

   W5 asked for caregiver reminders driven off those dates. A reminder is
   created here from a recorded appointment and nothing else: no date, no
   reminder. Every reminder names the date and the clinic, because "you have an
   appointment coming up" without a date is not actionable.
   ============================================================ */

const CLINIC_APPT_UI = {
  /* ---------- small shared pieces ---------------------------------- */
  certaintyChip(a){
    if(!a || !a.certainty) return '';
    if(a.certainty.level==='day') return badge('Date confirmed','b-ok','nodot');
    if(a.certainty.level==='approx') return badge('Date only — time not re-confirmed','b-warn','nodot');
    return badge('No date','b-neutral','nodot');
  },

  daysText(days){
    if(days===null || days===undefined) return '';
    if(days<0) return `${Math.abs(days)} day${Math.abs(days)===1?'':'s'} overdue`;
    if(days===0) return 'today';
    if(days===1) return 'tomorrow';
    return `in ${days} days`;
  },

  tone(a){
    if(!a || !a.date) return 'warn';
    const d=CLINIC_APPT.daysFrom(a.date, todayISO());
    if(d===null) return 'warn';
    if(d<0) return 'crit';
    if(d<=3) return 'warn';
    return 'info';
  },

  /* ---------- W4: the panel on the Hospital requests page ----------- */
  /* `only` narrows to one request id (used from the patient card). */
  panel(user, only){
    if(typeof CLINIC_APPT==='undefined') return '';
    const rows = repo.requests(user)
      .filter(r=>!['closed','rejected','declined'].includes(r.status) && (!only || r.id===only))
      .map(r=>({ r, a:CLINIC_APPT.forRequest(r) }))
      .filter(x=>x.a)
      .map(x=>({ ...x, days:CLINIC_APPT.daysFrom(x.a.date, todayISO()) }))
      .sort((p,q)=>(p.days===null?9999:p.days)-(q.days===null?9999:q.days));
    if(!rows.length){
      if(only) return '';
      return card('Clinic appointments (TCA)', alertBox('info','No appointment date is recorded yet.',
        `<span class="small">A TCA date is recorded on a hospital visit, or at post-visit follow-up. Nothing is listed here until someone records one — a request is not a booking.</span>`),
        {sub:'MOPC · SOPC · POPC · GOPC · Physiotherapy · specialist review'});
    }
    const overdue=rows.filter(x=>x.days!==null && x.days<0).length;
    const soon=rows.filter(x=>x.days!==null && x.days>=0 && x.days<=7).length;
    return card('Clinic appointments (TCA)',
      `<div class="grid g3" style="margin-bottom:12px">
        ${kpi('Booked', num(rows.length), 'with a recorded date', '', 'calendar')}
        ${kpi('Within 7 days', num(soon), 'to prepare transport', soon?'warn':'ok','clock')}
        ${kpi('Date passed', num(overdue), 'attendance not recorded', overdue?'crit':'ok','alert')}
      </div>
      ${table([
        {label:'Patient', render:x=>{const p=DB.db.patients.find(y=>y.id===x.a.patientId);
          if(!p) return '—';
          return donorMayNamePatient(user,p)
            ?`<div class="cellname">${esc(p.name)}<span class="sm">${esc(areaName(p.areaId))}</span></div>`
            :`<div class="cellname muted">Not named to this account<span class="sm">${esc(areaName(p.areaId))}</span></div>`;}},
        {label:'Clinic', render:x=>`${badge(CLINIC_APPT.short(x.a.clinic)||'Not stated', x.a.clinic?'b-info':'b-warn','nodot')}
          <span class="xs muted" style="display:block">${esc(x.a.targetFacility||x.r.facility||'')}</span>`},
        {label:'Date (TCA)', render:x=>`<span class="small mono">${fmtDate(x.a.date)}</span>
          <span class="xs ${x.days!==null&&x.days<0?'bold':''}" style="display:block">${esc(this.daysText(x.days))}</span>`},
        {label:'Certainty', render:x=>this.certaintyChip(x.a)},
        {label:'Where it came from', render:x=>`<span class="xs">${esc(x.a.sourceLabel)}</span>
          ${x.a.superseded?`<span class="xs muted" style="display:block">${x.a.superseded} earlier date${x.a.superseded===1?'':'s'} kept</span>`:''}`},
        {label:'', cls:'act', render:x=>`<div class="row" style="gap:5px;justify-content:flex-end">
          ${CLINIC_APPT_UI.canRecord(user)?`<button class="btn btn-xs btn-ghost" data-act="open-tca" data-id="${x.r.id}">${ic('calendar',12)} Revise</button>`:''}
          ${donorMayNamePatient(user,DB.db.patients.find(y=>y.id===x.a.patientId))?`<button class="btn btn-xs btn-ghost" data-act="open-request" data-id="${x.r.id}">Open</button>`:''}
        </div>`}
      ], rows, {emptyMsg:'No appointment date recorded in your scope.'})}
      ${overdue?alertBox('warn','A passed date is not an attendance record',
        `<span class="small">${num(overdue)} appointment date${overdue===1?' has':'s have'} passed with no attendance recorded. The date proves what the patient was told, not that they went. Record attendance with the visit note, or move the date with a reason.</span>`):''}`,
      {sub:'One active date per request. Revising a date keeps the date it replaced.'});
  },

  /* ---------- W5: the caregiver strip ------------------------------ */
  /* Shown in the caregiver console and on the requests page. Reads the same
     rows the panel reads, filtered to the person who will make the journey. */
  reminders(user, opts={}){
    if(typeof CLINIC_APPT==='undefined') return '';
    /* `upcoming()` returns a flat row: the appointment fields plus `request`
       and `days`. Filtering by who will make the journey happens here, on that
       shape, rather than on the panel's {request, appointment} pairs. */
    const rows = CLINIC_APPT.upcoming(user,{withinDays:opts.withinDays||14}).filter(x=>{
      if(opts.mine===false) return true;
      const p=DB.db.patients.find(y=>y.id===x.patientId);
      if(!p) return true;                       /* unknown patient: do not hide */
      if(p.caregiverId===user.id) return true;   /* mine */
      /* Area membership is not authority. A finance reader covers the county
         without being able to open any patient record, so areaIds alone put
         patients on this screen that the reader cannot open. Leak 19. */
      return (user.areaIds||[]).includes(p.areaId) && donorMayNamePatient(user,p);
    });
    if(!rows.length) return '';
    const due=rows.filter(x=>x.days<=3).length;
    return card(`Clinic visit reminders${due?` — ${due} in the next 3 days`:''}`,
      table([
        {label:'Who', render:x=>{const p=DB.db.patients.find(y=>y.id===x.patientId);
          if(!p) return '<b class="small">Patient</b>';
          if(!donorMayNamePatient(user,p)) return `<b class="small muted">Not named to this account</b><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`;
          return `<b class="small">${esc(p.name)}</b><span class="xs muted" style="display:block">${esc(areaName(p.areaId))}</span>`;}},
        {label:'When', render:x=>`<span class="small mono">${fmtDate(x.date)}</span>
          <span class="xs" style="display:block">${esc(this.daysText(x.days))}</span>`},
        {label:'Clinic & place', render:x=>`<span class="small">${esc(CLINIC_APPT.short(x.clinic)||'Clinic not stated')}</span>
          <span class="xs muted" style="display:block">${esc(x.targetFacility||'')}</span>`},
        {label:'', cls:'act', render:x=>`<button class="btn btn-xs btn-ghost" data-act="open-request" data-id="${x.request.id}">View</button>`}
      ], rows.slice(0,8), {emptyMsg:'No clinic date in the next two weeks.'}),
      {sub:'Built only from dates already recorded on a visit. No appointment is generated here.',
       foot:`<span class="xs muted">${ic('info',13)} A reminder is not a booking and not a diagnosis. Confirm the date with the hospital before travelling.</span>`});
  },

  /* ---------- W4: the console tab (all four consoles) -------------- */
  consoleTab(user){
    const panel=this.panel(user);
    const rem=this.reminders(user);
    return (rem||'') + (panel||'') + (typeof ATTENDANCE_REPORT!=='undefined' ? ATTENDANCE_REPORT.panel(user) : '');
  },

  canRecord(user){
    return !!(user && ['caregiver','chw','nurse','mcm','depthead','liaison','countyadmin','chief','assistant','coordinator'].includes(user.roleId));
  },

  /* ---------- the record / revise modal ---------------------------- */
  openModal(reqId){
    const r=(DB.db.requests||[]).find(x=>x.id===reqId);
    if(!r) return toast('Request not found','','err');
    /* The TCA form is a WRITE and it named the patient in its header. Neither
       condition was checked here: canRecord guards the button, not the action.
       Leak 37. */
    if(!this.canRecord(AUTH.user)) return toast('Access denied','Your role does not record clinic appointments.','err');
    const p=(DB.db.patients||[]).find(x=>x.id===r.patientId);
    if(p && !donorMayNamePatient(AUTH.user,p)) return toast('Access denied','This request relates to a patient outside your authority.','err');
    const cur=CLINIC_APPT.forRequest(r);
    const isBooking=cur && cur.isBooking!==false;
    openModal({ title:(isBooking?'Revise':'Record')+' clinic appointment (TCA)',
      body:`<form data-form="tca" data-id="${esc(r.id)}">
        ${alertBox('info', `${esc(r.no||r.code)} · ${esc(p?p.name:r.patientId)}`,
          `<span class="small">Record the date written on the clinic card. ${isBooking?'Changing it keeps the date it replaced.':'Nothing is recorded as attended — only the date the patient was told.'}</span>`)}
        <div class="form-row" style="margin-top:12px">
          <div class="fg"><label>Clinic the patient was told to attend *</label>
            <select name="clinic" required>
              ${CLINIC_APPT.TYPES.filter(t=>t.id!=='Home_Recovery').map(t=>`<option value="${t.id}" ${(cur&&cur.clinic)===t.id?'selected':''}>${esc(t.short)} — ${esc(t.label)}</option>`).join('')}
            </select></div>
          <div class="fg"><label>Date on the clinic card (TCA) *</label>
            <input type="date" name="date" required value="${esc(cur&&cur.date?cur.date:'')}"></div>
        </div>
        <div class="fg"><label>Hospital / clinic</label>
          <input name="targetFacility" value="${esc(cur&&cur.targetFacility?cur.targetFacility:(r.facility||''))}"></div>
        ${isBooking?`<div class="fg"><label>Reason for moving the date (kept with the date it replaced)</label>
          <input name="reason" placeholder="e.g. hospital moved the clinic; patient was admitted"></div>`:''}
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${ic('calendar',14)} ${isBooking?'Save revised date':'Record appointment'}</button>
        </div>
      </form>`, wide:false });
  },

  submit(fd, reqId, user){
    const r=(DB.db.requests||[]).find(x=>x.id===reqId);
    if(!r) return { ok:false, msg:'Request not found.' };
    const res=CLINIC_APPT.record(r, user, { clinic:fd.get('clinic'), date:fd.get('date'),
      targetFacility:fd.get('targetFacility'), reason:fd.get('reason') });
    if(res.ok && !res.unchanged){
      /* W5: one reminder per person who will act on the date, created only now
         that a date exists. The caregiver is the traveller; the liaison carries
         the hospital relationship. */
      const p=(DB.db.patients||[]).find(x=>x.id===r.patientId);
      const a=res.appointment;
      if(a && a.date && typeof notify==='function'){
        const who=p?p.name:'the patient';
        const when=`${CLINIC_APPT.short(a.clinic)} on ${fmtDate(a.date)}`;
        const lead=CLINIC_APPT.daysFrom(a.date, todayISO());
        if(p && p.caregiverId && p.caregiverId!==user.id){
          notify(p.caregiverId, `Clinic appointment ${res.revised?'moved':'recorded'}: ${when}`,
            `${who} is due at ${a.targetFacility||r.facility||'the hospital'}. ${lead!==null?this.daysText(lead)+'.':''} Confirm with the hospital before travelling.`, 'info', 'requests');
        }
        if(r.assignedTo && r.assignedTo!==user.id){
          notify(r.assignedTo, `Clinic appointment ${res.revised?'moved':'recorded'}: ${when}`,
            `${who} · ${r.no||r.code}.`, 'info', 'requests');
        }
      }
    }
    return res;
  }
};

if(typeof globalThis!=='undefined' && typeof CLINIC_APPT_UI!=='undefined') globalThis.CLINIC_APPT_UI=CLINIC_APPT_UI;
