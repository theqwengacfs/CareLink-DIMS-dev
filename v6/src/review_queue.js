/* ============================================================
   review_queue.js — W13 · MCM review queue, ordered by submission
   (batch 3, v6.11.13)

   The problem this fixes is an unfairness that looks like efficiency. When
   twenty clinical reports are waiting, the natural thing for a reviewer to do
   is open the one that is easiest, or the one from the loudest caregiver. The
   report submitted first then waits longest — and everyone learns to submit
   noisily rather than well.

   The rule enforced here:

     * the queue is ordered by **submission time**, oldest first;
     * **only the head of the queue is actionable** — the review buttons are
       rendered for it alone;
     * everything behind it is *visible*, with its position and its age, so
       nobody can claim their report was hidden;
     * a report may be **released** past the head only with a stated reason,
       which is recorded against that release. A safety valve, not a shortcut.

   Two exceptions are honest and are stated on the page rather than hidden:

     * a report a reviewer has already returned for correction is not re-queued
       at the back — the person who was asked to correct it goes to the front of
       the work, because they cannot proceed otherwise;
     * a report with a **safeguarding** note attached is surfaced separately as
       an attention item. That is not a reordering of the clinical queue and it
       does not make the report actionable.
   ============================================================ */

const REVIEW_QUEUE = {
  /* States in which a clinical report is waiting for the county MCM. The
     workflow writes these in care_workflow.js; nothing new is invented here. */
  WAITING: ['submitted','resubmitted'],
  WITH_REVIEWER: ['corrections_requested','correcting'],

  /* Build the queue for one reader, scoped exactly as the report list is. */
  build(user, opts={}){
    const ps = new Map(((typeof repo!=='undefined' && repo.patientList) ? repo.patientList(user) : []).map(p=>[p.id,p]));
    const county = (roleObj(user.roleId)||{}).scope||{};
    const global = county.geo==='global' || county.crossCounty;
    const rows = [];
    for(const r of (DB.db.careReviews||[])){
      if(!this.WAITING.includes(r.status)) continue;
      const p = ps.get(r.patientId);
      if(!p) continue;
      if(!global && p.countyId !== user.countyId) continue;
      const submittedAt = r.submittedAt || r.updatedAt || r.createdAt || '';
      rows.push({
        id: r.id, patientId: r.patientId, patientName: p.name, patientCode: p.code,
        areaId: p.areaId, countyId: p.countyId, cycleId: r.cycleId,
        dueDay: r.dueDay, policyDays: r.policyDays,
        status: r.status, version: r.version,
        submittedAt, submittedBy: r.submittedBy || r.preparedBy || '',
        preparedRole: r.preparedRole || '',
        /* Long stays need the fuller review; that is shown, not used to reorder. */
        long: Number(r.policyDays||0) >= 120,
        ageDays: submittedAt ? Math.max(0, Math.round((Date.now()-Date.parse(submittedAt))/86400000)) : null
      });
    }
    /* Oldest first. A row with no submission time sorts last and is labelled,
       rather than being presented as the newest or the oldest. */
    rows.sort((a,b)=>{
      const A=a.submittedAt?Date.parse(a.submittedAt):Infinity;
      const B=b.submittedAt?Date.parse(b.submittedAt):Infinity;
      if(A!==B) return A-B;
      return String(a.id).localeCompare(String(b.id));
    });
    rows.forEach((r,i)=>{ r.position=i+1; r.actionable = i===0; });

    /* A separate attention lane: reports returned to the caregiver, plus
       patients with a live safeguarding note. Neither is actionable here. */
    const returned = (DB.db.careReviews||[])
      .filter(r=>this.WITH_REVIEWER.includes(r.status) && ps.has(r.patientId))
      .map(r=>({ id:r.id, patientId:r.patientId, patientName:(ps.get(r.patientId)||{}).name,
        status:r.status, comment:r.reviewComment||'', at:r.updatedAt||r.submittedAt||'' }))
      .sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));

    let safeguard = [];
    if(typeof CARE_NOTES!=='undefined'){
      safeguard = CARE_NOTES.safeguarding(user, opts.safeguardDays||30)
        .filter(n=>ps.has(n.patientId))
        .map(n=>({ ...n, patientName:(ps.get(n.patientId)||{}).name }));
    }

    return {
      rows,
      head: rows[0] || null,
      queued: rows.length,
      oldestAge: rows.length ? Math.max(...rows.map(r=>r.ageDays===null?0:r.ageDays)) : 0,
      returned, safeguard,
      /* Releases recorded against this queue, so a reader can see when the head
         was skipped and by whom. */
      releases: (DB.db.reviewQueueReleases||[]).slice(-20).reverse()
    };
  },

  /* Release the head so a later report can be reviewed first. Requires a
     reason and holds a capability. The head is not removed from the queue: it
     keeps its place and its age, so it is still visibly first and still
     unattended. */
  release(user, reviewId, reason){
    if(!RBAC.has(user,'pdca.review') && !RBAC.has(user,'clinical.mcm') && !RBAC.has(user,'intl.medical'))
      return { ok:false, msg:'Releasing the head of the review queue requires the clinical review capability.' };
    const text = String(reason||'').trim();
    if(text.length < 12) return { ok:false, msg:'Give a reason of at least twelve characters. A release with no reason is indistinguishable from a skip.' };
    const q = this.build(user);
    if(!q.head) return { ok:false, msg:'There is no waiting report to release.' };
    if(q.head.id !== reviewId) return { ok:false, msg:'Only the report at the head of the queue can be released.' };
    if(!Array.isArray(DB.db.reviewQueueReleases)) DB.db.reviewQueueReleases=[];
    DB.db.reviewQueueReleases.push({
      id: uid('rqr'), reviewId, patientId:q.head.patientId,
      releasedBy:user.id, releasedByName:user.name, releasedAt:new Date().toISOString(),
      reason:text, waitedDays:q.head.ageDays
    });
    if(typeof AUDIT!=='undefined' && AUDIT.append)
      AUDIT.append({ actor:user.id, action:'pdca.queue.release', entity:'careReview', entityId:String(reviewId),
        detail:`Head of queue released after ${q.head.ageDays} day(s): ${text}` });
    DB.save();
    return { ok:true, msg:'Head released with a reason. It keeps its place and its age in the queue.' };
  },

  /* Whether a given report may be acted on by this reader right now. */
  canActOn(user, reviewId){
    const q = this.build(user);
    return !!(q.head && q.head.id === reviewId);
  },

  /* ---------- rendering ------------------------------------------- */
  panel(user){
    const q = this.build(user);
    if(!q.queued && !q.returned.length && !q.safeguard.length){
      return card('Clinical review queue',
        emptyState('Nothing is waiting','No clinical report is submitted for review in your scope. That is a statement about the queue, not a reflection on anyone.','check'),
        { sub:'Ordered by submission time; the oldest submission is reviewed first' });
    }
    const head = q.head;
    const rest = q.rows.slice(1);
    return card('Clinical review queue',
      (head
        ? `<div class="alert ${head.ageDays>=3?'warn':'info'}" style="margin-bottom:14px">${ic('clock',16)}<div>
            <b>Review next: ${esc(head.patientName)} — submitted ${esc(fmtDate(head.submittedAt))}${head.ageDays!==null?` (${head.ageDays} day${head.ageDays===1?'':'s'} ago)`:''}</b>
            <span class="small">${esc(head.patientCode)} · ${esc(areaName(head.areaId))} · ${head.long?'120+ day report, full review required':'standard review'}${head.actionable?'':' · released to a later position'}</span>
          </div></div>` +
          `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">
            <button class="btn btn-sm btn-primary" data-act="mcm-review" data-id="${esc(head.id)}">${ic('check',14)} Open this review</button>
            <button class="btn btn-sm btn-ghost" data-act="queue-release" data-id="${esc(head.id)}">${ic('route',14)} Release the head with a reason</button>
          </div>`
        : `<div class="alert info" style="margin-bottom:14px">${ic('info',16)}<div><b>No report is waiting for first review</b>
            <span class="small">Reports returned to a caregiver are listed below. They are not re-queued at the back: the person asked to correct one goes to the front of the work.</span></div></div>`) +
      (rest.length ? `<h4 style="margin:16px 0 8px">Queued behind it (not actionable yet)</h4>
        ${table([
          { label:'#', w:'52px', render:r=>`<span class="mono">${r.position}</span>` },
          { label:'Patient', render:r=>`<b class="small">${esc(r.patientName)}</b>
              <span class="xs muted" style="display:block">${esc(r.patientCode)} · ${esc(areaName(r.areaId))}</span>` },
          { label:'Submitted', render:r=>`<span class="small">${r.submittedAt?esc(fmtDate(r.submittedAt)):'<span class="xs muted">time not recorded</span>'}</span>
              ${r.ageDays!==null?`<span class="xs muted" style="display:block">${r.ageDays} day${r.ageDays===1?'':'s'} waiting</span>`:''}` },
          { label:'Type', render:r=>badge(r.long?'120+ day':'Standard', r.long?'b-warn':'b-neutral','nodot') },
          { label:'', cls:'act', render:r=>`<span class="xs muted">waiting</span>` }
        ], rest, {compact:true})}
        <p class="xs muted" style="margin-top:6px">Visible so nothing is hidden, not actionable so nothing is jumped. A reviewer cannot open a queued report before the one ahead of it without releasing the head with a stated reason.</p>`
        : '') +
      (q.returned.length ? `<h4 style="margin:18px 0 8px">Returned to a caregiver for correction</h4>
        ${table([
          { label:'Patient', render:r=>`<b class="small">${esc(r.patientName||'')}</b>` },
          { label:'State', render:r=>badge(r.status==='correcting'?'Being corrected':'Correction requested', r.status==='correcting'?'b-info':'b-warn','nodot') },
          { label:'Reviewer comment', render:r=>`<span class="small">${esc(String(r.comment||'').slice(0,160))}</span>` },
          { label:'', cls:'act', render:r=>`<span class="xs muted">${r.at?esc(fmtDate(r.at)):''}</span>` }
        ], q.returned, {compact:true})}` : '') +
      (q.safeguard.length ? `<h4 style="margin:18px 0 8px">Safeguarding notes needing attention</h4>
        <div class="alert warn" style="margin-bottom:8px">${ic('alert',16)}<div><b>These are not a reordering of the review queue</b>
          <span class="small">A safeguarding note is shown here so it is not buried inside one patient's record. It does not make any report actionable and it does not move anyone up the clinical queue.</span></div></div>
        ${table([
          { label:'Patient', render:n=>`<b class="small">${esc(n.patientName||'')}</b>` },
          { label:'Note', render:n=>`<span class="small">${esc(n.body)}</span>` },
          { label:'Who & when', render:n=>`<span class="small">${esc(String(n.byName||'').replace(/^Demo - /,''))}</span>
              <span class="xs muted" style="display:block">${fmtDate(n.at)}</span>` }
        ], q.safeguard.slice(0,8), {compact:true})}` : '') +
      (q.releases.length ? `<h4 style="margin:18px 0 8px">Head released past, with reasons</h4>
        ${table([
          { label:'Released by', render:r=>esc(String(r.releasedByName||'')) },
          { label:'Waited', render:r=>`<span class="mono">${r.waitedDays==null?'—':r.waitedDays+'d'}</span>` },
          { label:'Reason', render:r=>`<span class="small">${esc(r.reason)}</span>` },
          { label:'When', render:r=>`<span class="xs muted">${fmtDate(r.releasedAt)}</span>` }
        ], q.releases, {compact:true})}` : ''),
      { sub:'Oldest submission first. Only the head is actionable, so no one is penalised for the order they happened to submit in.' });
  }
};

if(typeof globalThis!=='undefined' && typeof REVIEW_QUEUE!=='undefined') globalThis.REVIEW_QUEUE=REVIEW_QUEUE;
