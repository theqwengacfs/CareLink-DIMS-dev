/* Legacy client-side announcement helpers. Audience rules and per-person fields
   here do not enforce server-side authorization or prove delivery. A reviewed
   server workflow and durable receipts are still required. */
const ANNOUNCEMENTS = (() => {
  const NEEDS_ACK = ['critical', 'policy', 'safeguarding'];
  /* Where a receipt that the host has not yet confirmed waits. A per-person
     receipt is written into the notice so a host copy that contains it is proof
     of acceptance; this queue keeps the ones that were made while offline from
     being lost if the browser copy is replaced before the host has them. */
  const PENDING_KEY = 'carelink.notice.pending.v1';
  function pendingQueue(){
    try { const q = JSON.parse(Store.get(PENDING_KEY) || '[]'); return Array.isArray(q) ? q : []; }
    catch (_e) { return []; }
  }
  function writePending(q){
    try { Store.set(PENDING_KEY, JSON.stringify(q.slice(-200))); return true; } catch (_e) { return false; }
  }
  const SEVERITY = {
    info: { label: 'Information', tone: 'info' },
    policy: { label: 'Policy', tone: 'warn' },
    safeguarding: { label: 'Safeguarding', tone: 'crit' },
    critical: { label: 'Urgent', tone: 'crit' },
  };

  function blank(db) {
    if (!db.announcements) db.announcements = [];
    return db.announcements;
  }

  /* The audience shapes a notice may use. Each is a rule, not a list. */
  const AUDIENCES = {
    everyone: { label: 'Everyone', hint: 'Every active member of staff.' },
    county: { label: 'One county office', hint: 'Active staff whose home office is that county.' },
    department: { label: 'One department', hint: 'Active staff in that department, in any county.' },
    area: { label: 'One ministry area', hint: 'The caregivers, coordinator and MCM responsible for that area.' },
    role: { label: 'One role', hint: 'Every holder of that role.' },
    people: { label: 'Named people', hint: 'Only the people you choose.' },
  };

  function normalise(a) {
    return {
      audience: AUDIENCES[a && a.audience] ? a.audience : 'invalid',
      countyId: (a && a.countyId) || '',
      departmentId: (a && a.departmentId) || (a && a.dept) || '',
      areaId: (a && a.areaId) || '',
      roleId: (a && a.roleId) || '',
      userIds: Array.isArray(a && a.userIds) ? a.userIds.filter(Boolean) : [],
    };
  }

  /* Who a rule actually reaches, evaluated against the register as it is now. */
  function resolve(db, audience) {
    const a = normalise(audience);
    const active = (db.users || []).filter(u => u && u.status === 'active' && u.active !== false && !u.unconfirmed);
    switch (a.audience) {
      case 'county': return active.filter(u => u.countyId === a.countyId);
      case 'department': return active.filter(u => (u.departmentId || u.dept) === a.departmentId);
      case 'role': return active.filter(u => u.roleId === a.roleId);
      case 'people': {
        const set = new Set(a.userIds);
        return active.filter(u => set.has(u.id) || set.has(u.username));
      }
      case 'area': {
        const ids = new Set();
        (db.patients || []).forEach(p => { if (p && p.areaId === a.areaId && p.caregiverId) ids.add(p.caregiverId); });
        return active.filter(u => ids.has(u.id)
          || (u.roleId === 'coordinator' && (u.areaIds || []).includes(a.areaId))
          || (u.roleId === 'mcm' && (db.patients || []).some(p => p && p.areaId === a.areaId && p.countyId === u.countyId)));
      }
      case 'everyone': return active;
      default: return [];
    }
  }

  /* Who the rule *names*, before the eligibility filter is applied.

     resolve() deliberately leaves out seats that are unconfirmed, inactive or
     awaiting a surname, because a notice must not be addressed to an account
     nobody may use yet. The effect of that is quieter than it looks: of 93
     accounts in this register, 57 are unconfirmed, so a single letter of the
     rule reaches 36 people and the other 57 are told nothing.

     That is a defensible rule and a bad silence. Selecting the Nyalenda ministry
     area reached the coordinator and the MCM, and not the caregiver who holds
     all 286 of that area's patients - all 8 caregivers in the register are
     unconfirmed - and the author was shown "2 people" with no indication that
     the rule had found anybody else at all. A notice about a clinic day reads as
     sent, and one of the two people it was really for never receives it.

     This returns the same shape as resolve() so the difference can be stated:
     named - reached. */
  const BLOCKED = user => user.unconfirmed ? 'unconfirmed'
    : (user.active === false || user.status !== 'active') ? 'inactive' : '';

  function addressed(db, audience) {
    const a = normalise(audience);
    const body = user => BLOCKED(user) ? '' : 'usable';
    /* Everything the rule selects, usable or not. The audience predicates are
       the same ones resolve() applies; only the eligibility gate differs. */
    const all = (db.users || []).filter(u => u && u.username);
    const keep = u => {
      switch (a.audience) {
        case 'county': return u.countyId === a.countyId;
        case 'department': return (u.departmentId || u.dept) === a.departmentId;
        case 'role': return u.roleId === a.roleId;
        case 'people': return a.userIds.includes(u.id) || a.userIds.includes(u.username);
        case 'everyone': return true;
        case 'area': return false;   /* handled below, it needs the register */
        default: return false;
      }
    };
    if (a.audience === 'area') {
      /* Caregiver association is the patient register's, not the account's. */
      const ids = new Set();
      (db.patients || []).forEach(p => { if (p && p.areaId === a.areaId && p.caregiverId) ids.add(p.caregiverId); });
      return all.filter(u => ids.has(u.id) || ids.has(u.username)
        || (u.roleId === 'coordinator' && (u.areaIds || []).includes(a.areaId))
        || (u.roleId === 'mcm' && (db.patients || []).some(p => p && p.areaId === a.areaId && p.countyId === u.countyId)))
        .map(u => ({ user:u, usable: !BLOCKED(u), why: BLOCKED(u) }));
    }
    return all.filter(keep).map(u => ({ user:u, usable: !!body(u), why: BLOCKED(u) }));
  }

  /* The audience has to be one the author could actually be trusted to define.
     A county officer may address their own county or a subset of it; only a
     global role may address everybody or another county. */
  function canAddress(user, audience) {
    if (!user) return { ok: false, msg: 'No author.' };
    const a = normalise(audience);
    const global = (() => {
      try { return (typeof isGlobal === 'function' ? isGlobal(user) : false) || (roleObj(user.roleId) || {}).scope?.geo === 'global'; } catch (_e) { return false; }
    })();
    if (!AUDIENCES[a.audience]) return {ok:false, msg:'Choose a valid audience.'};
    if (global) return { ok: true };
    // Dynamic role, area, department and named audiences can grow across county
    // boundaries after publication. Until server scope is designed, allow only
    // the author's own explicitly selected county for county-scoped authors.
    if (a.audience !== 'county' || !user.countyId || a.countyId !== user.countyId) return {ok:false,msg:'Only your own county audience is available here.'};
    return { ok: true };
  }

  /* Record the currently resolved audience size, not a delivery receipt. */
  function publish(db, user, input = {}, opts = {}) {
    if (!user || !(isGlobal(user) || ['depthead','assistant','countyadmin','coordinator','mcm','hr','welfare','mediahead','auditor'].includes(user.roleId) || RBAC.has(user,'org.manage'))) return {ok:false,msg:'This role may not publish notices.'};
    if (Array.isArray(db.announcements) && db.announcements.length >= 500) return {ok:false,msg:'Notice capacity reached; existing records have been preserved. Contact an administrator.'};
    const title = String(input.title || '').trim();
    const body = String(input.body || '').trim();
    if (!title) return { ok: false, msg: 'Give the notice a title.' };
    if (title.length > 160) return { ok: false, msg: 'The title is too long; nothing was published.' };
    if (!body) return { ok: false, msg: 'Give the notice a body.' };
    if (body.length > 4000) return { ok: false, msg: 'The body is too long; nothing was published.' };
    const audience = normalise(input);
    const allowed = canAddress(user, audience);
    if (!allowed.ok) return { ok: false, msg: allowed.msg };
    const reached = resolve(db, audience);
    /* Who the rule named but could not reach. Recorded on the notice so the
       author's confirmation can say "2 of 4", and so a later reader of the
       record can see the notice was never as wide as its label. */
    const namedRows = addressed(db, audience);
    const named = namedRows.length;
    const excluded = namedRows.filter(r => !r.usable)
      .reduce((acc, r) => { acc[r.why] = (acc[r.why] || 0) + 1; return acc; }, {});
    if (!reached.length) {
      return { ok: false,
        msg: named
          ? `That audience names ${named} ${named === 1 ? 'account' : 'accounts'}, but none of them can sign in yet (${describeExcluded(excluded)}), so nothing was published.`
          : 'That audience currently includes nobody, so nothing was published.' };
    }
    const severity = SEVERITY[input.severity] ? input.severity : 'info';
    const now = opts.now || new Date().toISOString();
    const rec = {
      id: opts.id || `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title, body, severity,
      audience,
      audienceLabel: label(db, audience),
      resolvedCount: reached.length,
      /* How many the rule named, and why the rest cannot be reached yet. */
      namedCount: named,
      excludedCount: named - reached.length,
      excludedWhy: excluded,
      exclusionNote: exclusionNote(reached.length, named, excluded),
      needsAcknowledgement: NEEDS_ACK.includes(severity) || Boolean(input.needsAcknowledgement),
      authorId: user.id, authorName: String(user.name || '').replace(/^Demo - /, ''),
      authorRole: (() => { try { return (roleObj(user.roleId) || {}).name || ''; } catch (_e) { return ''; } })(),
      publishedAt: now,
      withdrawn: false,
      /* Read receipts are per person, added as people open the notice. */
      seen: {}, acknowledged: {},
    };
    blank(db).unshift(rec);
    return { ok: true, rec };
  }

  const WHY = { unconfirmed: 'not yet confirmed', inactive: 'not active' };

  function describeExcluded(excluded) {
    return Object.keys(excluded)
      .map(k => `${excluded[k]} ${WHY[k] || k}`)
      .join(', ');
  }

  /* What an author is owed when part of the audience cannot be reached. Silence
     was the fault: the label said "One ministry area \u00b7 Nyalenda" and the
     count said 2, and nothing said that the caregiver holding 286 patients in
     that area had been named and left out. */
  function exclusionNote(reached, named, excluded) {
    const left = named - reached;
    if (!left) return '';
    return `${reached} of the ${named} accounts this audience names can be reached. `
      + `${left} cannot sign in yet (${describeExcluded(excluded)}) and will not see it.`;
  }

  function label(db, audience) {
    const a = normalise(audience);
    let name = '';
    try {
      if (a.audience === 'county') name = countyName(a.countyId);
      if (a.audience === 'department') name = (deptObj(a.departmentId) || {}).name || a.departmentId;
      if (a.audience === 'area') name = areaName(a.areaId);
      if (a.audience === 'role') name = (roleObj(a.roleId) || {}).name || a.roleId;
      if (a.audience === 'people') name = `${a.userIds.length} named ${a.userIds.length === 1 ? 'person' : 'people'}`;
    } catch (_e) { name = ''; }
    if (a.audience === 'everyone') return 'Everyone';
    return `${AUDIENCES[a.audience].label}${name ? ' · ' + name : ''}`;
  }

  /* The notices one person may see right now. Withdrawn notices stay visible to
     their author (so they can see the withdrawal took effect) and vanish for
     everybody else. An expired notice stops appearing without being deleted,
     because a notice that was sent is part of the record. */
  function visibleTo(db, user, now = new Date().toISOString()) {
    if (!db || !user) return [];
    return blank(db).filter(a => {
      if (!a) return false;
      if (a.withdrawn) return a.authorId === user.id;
      if (a.expiresAt && String(a.expiresAt) < now) return false;
      return resolve(db, a.audience).some(u => u.id === user.id);
    });
  }

  function markSeen(db, user, id, now = new Date().toISOString(), opts = {}) {
    const rec = blank(db).find(a => a && a.id === id);
    if (!rec || !user || rec.withdrawn || (rec.expiresAt && String(rec.expiresAt) < now)) return false;
    if (!resolve(db, rec.audience).some(u => u.id === user.id)) return false;
    rec.seen = rec.seen || {};
    if (!rec.seen[user.id]) rec.seen[user.id] = now;
    stampPending(rec, user, 'seen', rec.seen[user.id], opts.pending);
    return true;
  }

  function acknowledge(db, user, id, now = new Date().toISOString(), opts = {}) {
    const rec = blank(db).find(a => a && a.id === id);
    if (!rec || !user || rec.withdrawn || (rec.expiresAt && String(rec.expiresAt) < now)) return { ok: false, msg: 'That notice is no longer available.' };
    if (!resolve(db, rec.audience).some(u => u.id === user.id)) return { ok: false, msg: 'That notice was not addressed to you.' };
    rec.seen = rec.seen || {};
    rec.acknowledged = rec.acknowledged || {};
    rec.seen[user.id] = rec.seen[user.id] || now;
    /* An acknowledgement is recorded once. A second tap cannot move the date,
       because the date is evidence of when the person first read it. */
    if (!rec.acknowledged[user.id]) rec.acknowledged[user.id] = now;
    stampPending(rec, user, 'acknowledged', rec.acknowledged[user.id], opts.pending);
    return { ok: true, rec, pending: !!(rec.pending && rec.pending[user.id] && rec.pending[user.id].acknowledged) };
  }

  /* A receipt is only "confirmed" once a host copy contains it. Until then the
     person's own record says the receipt is still held here, which is the truth
     the author needs ("31 people read it" must not include a receipt the server
     never received). */
  function stampPending(rec, user, kind, at, pending) {
    rec.pending = rec.pending || {};
    const mine = rec.pending[user.id] = rec.pending[user.id] || {};
    if (pending) {
      if (!mine[kind]) mine[kind] = at;
      const q = pendingQueue().filter(x => !(x.userId === user.id && x.noticeId === rec.id && x.kind === kind));
      q.push({ userId: user.id, noticeId: rec.id, kind, at: mine[kind] });
      writePending(q);
    } else {
      delete mine[kind];
      if (!Object.keys(mine).length) delete rec.pending[user.id];
    }
  }

  /* Runs when a host copy replaces the browser's document. Receipts are
     add-only in both directions: what the host already holds wins, what it does
     not hold is carried forward and stays marked pending. */
  function carryReceipts(from, into) {
    if (!from || !into) return { carried: 0, confirmed: 0 };
    const host = Array.isArray(into.announcements) ? into.announcements : (into.announcements = []);
    let carried = 0, confirmed = 0;
    for (const local of (Array.isArray(from.announcements) ? from.announcements : [])) {
      if (!local || !local.id) continue;
      const rec = host.find(a => a && a.id === local.id);
      if (!rec) continue;
      const localPending = local.pending || {};
      for (const kind of ['seen', 'acknowledged']) {
        const localMap = local[kind] || {};
        const hostMap = rec[kind] = rec[kind] || {};
        for (const [uid, at] of Object.entries(localMap)) {
          const wasPending = Boolean(localPending[uid] && localPending[uid][kind]);
          if (hostMap[uid]) {
            /* The host has it: the receipt is confirmed, and any pending marker
               for it - including one carried over from the local copy - is no
               longer true. */
            if (rec.pending && rec.pending[uid]) {
              delete rec.pending[uid][kind];
              if (!Object.keys(rec.pending[uid]).length) delete rec.pending[uid];
            }
            if (wasPending) confirmed++;
            continue;
          }
          hostMap[uid] = at;
          carried++;
          if (wasPending) {
            rec.pending = rec.pending || {};
            rec.pending[uid] = rec.pending[uid] || {};
            rec.pending[uid][kind] = localPending[uid][kind];
          }
        }
      }
    }
    if (typeof Store !== 'undefined') {
      const remaining = pendingQueue().filter(p => {
        const rec = host.find(a => a && a.id === p.noticeId);
        return !(rec && rec[p.kind] && rec[p.kind][p.userId]);
      });
      writePending(remaining);
    }
    return { carried, confirmed };
  }

  /* The receipts this person is still waiting to have confirmed. */
  function pendingFor(db, user) {
    if (!db || !user) return [];
    return blank(db).filter(a => a && a.pending && a.pending[user.id]).map(a => ({
      id: a.id, title: a.title,
      seen: Boolean(a.pending[user.id].seen),
      acknowledged: Boolean(a.pending[user.id].acknowledged),
    }));
  }

  function withdraw(db, user, id, reason = '') {
    const rec = blank(db).find(a => a && a.id === id);
    if (!rec) return { ok: false, msg: 'That notice no longer exists.' };
    if (rec.authorId !== user.id && !RBAC.has(user, 'org.manage')) {
      return { ok: false, msg: 'Only the author or an organisation administrator may withdraw a notice.' };
    }
    rec.withdrawn = true;
    rec.withdrawnAt = new Date().toISOString();
    rec.withdrawalReason = String(reason || '').slice(0, 300);
    return { ok: true, rec };
  }

  /* How far a notice actually reached, for the author's own view and for audit.
     "Sent to 40 people" and "read by 31" are different statements. */
  function receipt(db, id) {
    const rec = blank(db).find(a => a && a.id === id);
    if (!rec) return null;
    const audience = resolve(db, rec.audience);
    const seen = audience.filter(u => rec.seen && rec.seen[u.id]).length;
    const acknowledged = audience.filter(u => rec.acknowledged && rec.acknowledged[u.id]).length;
    const pendingSeen = audience.filter(u => rec.pending && rec.pending[u.id] && rec.pending[u.id].seen).length;
    const pendingAck = audience.filter(u => rec.pending && rec.pending[u.id] && rec.pending[u.id].acknowledged).length;
    return {
      audience: audience.length,
      seen,
      acknowledged,
      /* Receipts the browser holds but the host copy did not contain on the last
         refresh. They are receipts, not deliveries: counted separately. */
      pendingSeen,
      pendingAcknowledged: pendingAck,
      outstanding: rec.needsAcknowledgement ? audience.length - acknowledged : audience.length - seen,
      needsAcknowledgement: rec.needsAcknowledgement,
    };
  }

  /* What the bell shows: unread notices, not unread notification rows. A notice is
     unread until that person has opened it, whatever else they have read. */
  function unread(db, user) {
    return visibleTo(db, user).filter(a => !(a.seen && a.seen[user.id]));
  }

  return { AUDIENCES, SEVERITY, NEEDS_ACK, resolve, addressed, canAddress, publish, label, visibleTo,
    markSeen, acknowledge, withdraw, receipt, unread, normalise, blank,
    carryReceipts, pendingFor, pendingQueue };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ANNOUNCEMENTS;
