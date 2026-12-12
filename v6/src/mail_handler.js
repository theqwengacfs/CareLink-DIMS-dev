/* ============================================================
   mail_handler.js — W16 · the inbox as a mail handler
   (batch 4, v6.11.14). Prompt 3.

   The existing messaging path sends a message into a thread chosen by a route
   table. That is fine for "message the department" and wrong for the thing the
   prompt actually asks for, which is a mail handler: To / CC / BCC, threads, a
   subject, attachments by reference, read receipts, and per-recipient access.

   The design decision that matters is not the fields. It is this:

     **A CC cannot read what a BCC was sent.**

   That is a confidentiality property, not a UI preference. If a BCC recipient
   is in the stored `to` list, then every CC recipient's screen can reveal them,
   and the whole point of a blind copy is gone. So the module stores the two
   lists separately and every read is filtered by the caller's own id:

     * `to` and `cc` see each other, and see the message;
     * a `bcc` recipient sees the message, and sees themselves in it, but sees
       no other bcc;
     * nobody who is not addressed sees it at all — including an administrator,
       because being able to administer mail is not the same as being able to
       read a person's mail;
     * the **visible recipient list is always shown before send**, so the sender
       knows exactly what a CC will reveal.

   Attachment policy: **by reference only**. A file is named by id and hash and
   read through the document store's own access check, never copied into a
   message. A message that carried a copy of a patient document would leak it
   to everyone who can read the message, and the message has no patient
   access rules of its own.

   BCC to an address outside the workspaces's own accounts is refused. There is
   no external mail transport, so accepting it would silently drop the message
   while telling the sender it was sent.
   ============================================================ */

const MAIL = (() => {
  const COLLECTION = 'mailMessages';
  const MAX_SUBJECT = 140;
  const MAX_BODY = 8000;
  const list = db => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = v => String(v == null ? '' : v).trim();
  const fail = (msg, code = 'mail_denied', status = 400) => ({ ok: false, msg, code, status });

  const can = (user, cap) => {
    try { const p = RBAC.permsFor(user); return p instanceof Set ? p.has(cap) : !!(p || {})[cap]; }
    catch (_e) { return false; }
  };
  const accounts = db => (db && Array.isArray(db.users) ? db.users : []);
  const accountById = (db, id) => accounts(db).find(u => u && u.id === id) || null;

  /* Who is addressed, in the one shape every function uses. `to`, `cc` and
     `bcc` are kept apart on purpose: merging them is the bug this module
     exists to prevent. */
  function addresses(m) {
    return {
      to: (m && Array.isArray(m.to) ? m.to : []).slice(),
      cc: (m && Array.isArray(m.cc) ? m.cc : []).slice(),
      bcc: (m && Array.isArray(m.bcc) ? m.bcc : []).slice()
    };
  }

  /* The only function that decides whether a person may read a message. Every
     other read path goes through it. */
  function mayRead(db, user, m) {
    if (!user || !user.id || !m) return false;
    const a = addresses(m);
    if (m.from === user.id) return true;
    /* An administrator is not granted read access by role. Mail is personal. */
    return a.to.includes(user.id) || a.cc.includes(user.id) || a.bcc.includes(user.id);
  }

  /* What a given reader may see of the recipient list. This is the whole
     confidentiality rule in one place. */
  function visibleAddresses(db, user, m) {
    if (!mayRead(db, user, m)) return { to: [], cc: [], bcc: [], hidden: true };
    const a = addresses(m);
    const nameOf = id => {
      const u = accountById(db, id);
      return u ? { id, name: u.name || u.id, roleId: u.roleId || '' } : { id, name: id, roleId: '' };
    };
    /* A bcc recipient sees themselves and nobody else in bcc. */
    const bcc = a.bcc.includes(user.id) ? [nameOf(user.id)] : [];
    return { to: a.to.map(nameOf), cc: a.cc.map(nameOf), bcc, hidden: false };
  }

  /* --- compose ---------------------------------------------------------- */
  /* Validates a draft without sending it, so the compose screen can show the
     visible recipient list before anything leaves. */
  function check(db, user, draft = {}) {
    if (!can(user, 'message.use')) return fail('Your role may not send messages.', 'mail_capability', 403);
    const to = (Array.isArray(draft.to) ? draft.to : []).map(clean).filter(Boolean);
    const cc = (Array.isArray(draft.cc) ? draft.cc : []).map(clean).filter(Boolean);
    const bcc = (Array.isArray(draft.bcc) ? draft.bcc : []).map(clean).filter(Boolean);
    const subject = clean(draft.subject).slice(0, MAX_SUBJECT);
    const body = clean(draft.body);
    const problems = [];
    if (!to.length && !cc.length && !bcc.length) problems.push('A message needs at least one recipient.');
    /* Duplicates across lists are an ambiguity, not an error — but they must be
       decided once per address, not once per list. An earlier attempt dropped
       the address from both lists and reported two overrides, which loses the
       recipient entirely: the worst possible reading of "most restrictive".
       So: one pass over the union, the most restrictive list wins, and the
       override is reported. */
    const RANK = { to: 0, cc: 1, bcc: 2 };            /* higher wins: more hidden */
    const overridden = [];
    const decided = new Map();
    const consider = (id, label) => {
      const held = decided.get(id);
      if (held === undefined) { decided.set(id, label); return; }
      if (RANK[label] > RANK[held]) {
        if (held !== 'to') overridden.push(`${id} was on ${label} and ${held}; ${label} wins because it hides more.`);
        else overridden.push(`${id} was on ${held} and ${label}; ${label} wins because it hides more.`);
        decided.set(id, label);
      } else if (RANK[label] < RANK[held]) {
        overridden.push(`${id} was on ${label} and ${held}; ${held} wins because it hides more.`);
      }
    };
    for (const id of to) consider(id, 'to');
    for (const id of cc) consider(id, 'cc');
    for (const id of bcc) consider(id, 'bcc');
    const finalTo = [], finalCc = [], finalBcc = [];
    for (const [id, label] of decided) {
      if (label === 'to') finalTo.push(id);
      else if (label === 'cc') finalCc.push(id);
      else finalBcc.push(id);
    }
    for (const id of [...finalTo, ...finalCc, ...finalBcc]) {
      const u = accountById(db, id);
      if (!u) { problems.push(`${id} is not an account in this workspace.`);
        continue; }
      /* An external address has no transport: refusing is honest, accepting
         and silently dropping is not. */
      if (!u.active || u.disabled) problems.push(`${u.name || id} is not an active account.`);
    }
    return {
      ok: problems.length === 0, problems, overridden,
      to: finalTo, cc: finalCc, bcc: finalBcc, subject, body,
      /* Shown before send. This is what a CC recipient will be able to see. */
      visibleTo: finalTo, visibleCc: finalCc,
      hiddenCount: finalBcc.length,
      warning: finalBcc.length ? `${finalBcc.length} recipient${finalBcc.length === 1 ? '' : 's'} will be hidden from everyone else on this message, including ${finalCc.length ? 'the CC list' : 'the To list'}.` : ''
    };
  }

  /* --- send -------------------------------------------------------------- */
  function send(db, user, draft = {}) {
    const chk = check(db, user, draft);
    if (!chk.ok) return fail(chk.problems.join(' '), 'mail_invalid');
    if (!chk.body && !chk.subject) return fail('A message needs a subject or a body.', 'mail_empty');
    /* The existing content screen still applies: it is not bypassed by the new
       path. */
    if (typeof MESSAGING !== 'undefined' && MESSAGING.screen) {
      const s = MESSAGING.screen(chk.body, user);
      if (s && s.blocked) return fail(s.reason, 'mail_screened');
    }
    const now = new Date().toISOString();
    const m = {
      id: 'mail-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      from: user.id, to: chk.to, cc: chk.cc, bcc: chk.bcc,
      subject: chk.subject, body: chk.body,
      thread: clean(draft.thread) || ('mt-' + Date.now().toString(36)),
      at: now, readBy: [user.id],
      receipts: draft.receipts !== false,
      attachments: (Array.isArray(draft.attachments) ? draft.attachments : [])
        .filter(a => a && a.id).map(a => ({ id: a.id, hash: a.hash || '', name: clean(a.name).slice(0, 120) })),
      kind: draft.kind === 'patient' ? 'patient' : 'general'
    };
    list(db).push(m);
    if (typeof AUDIT !== 'undefined' && AUDIT.append) {
      AUDIT.append({ actor: user.id, action: 'mail.sent', entity: 'mail', entityId: m.id,
        detail: `${chk.to.length} To, ${chk.cc.length} CC, ${chk.bcc.length} BCC · subject "${chk.subject.slice(0, 60)}"` });
    }
    if (typeof DB !== 'undefined' && DB.save) DB.save();
    return { ok: true, message: m, check: chk };
  }

  /* --- read ------------------------------------------------------------- */
  function inbox(db, user, opts = {}) {
    const rows = list(db).filter(m => mayRead(db, user, m) && m.from !== user.id);
    const unread = rows.filter(m => !(m.readBy || []).includes(user.id));
    const threads = new Map();
    for (const m of rows) threads.set(m.thread, (threads.get(m.thread) || []).concat(m));
    const threadRows = [...threads.entries()].map(([thread, msgs]) => {
      const latest = msgs.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
      const vis = visibleAddresses(db, user, latest);
      return {
        thread, latest: latest.id, subject: latest.subject || '(no subject)',
        from: latest.from, at: latest.at, count: msgs.length,
        unread: msgs.filter(m => !(m.readBy || []).includes(user.id)).length,
        /* The recipient list as this reader may see it — and how much of it is
           hidden from them, stated rather than silently trimmed. */
        to: vis.to.map(x => x.name), cc: vis.cc.map(x => x.name),
        youWereBlind: vis.bcc.length > 0,
        blindCount: vis.bcc.length,
        /* How much of the distribution this reader cannot see. Stated as a
           number, never as a name: a reader must not be misled into thinking
           they have seen everyone who received the message. */
        hiddenFromYou: Math.max(0, addresses(latest).bcc.length - vis.bcc.length)
      };
    }).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return { ok: true, threads: threadRows, unread: unread.length, total: rows.length };
  }

  /* One thread, as one reader may see it. Each message is filtered
     individually: a reader may be on the To list of one message in a thread and
     not on the next. */
  function thread(db, user, threadId) {
    const msgs = list(db).filter(m => m.thread === threadId && mayRead(db, user, m));
    if (!msgs.length) return fail('That message is not addressed to you.', 'mail_not_addressed', 403);
    return {
      ok: true,
      messages: msgs.sort((a, b) => String(a.at).localeCompare(String(b.at))).map(m => {
        const vis = visibleAddresses(db, user, m);
        return {
          id: m.id, from: m.from, subject: m.subject, body: m.body, at: m.at,
          to: vis.to, cc: vis.cc, bcc: vis.bcc,
          /* Stated per message, so a reader is never misled into thinking they
             have seen the whole distribution. */
          hiddenFromYou: Math.max(0, addresses(m).bcc.length - vis.bcc.length),
          attachments: (m.attachments || []).map(a => ({ id: a.id, name: a.name, hash: a.hash })),
          readBy: (m.readBy || []).length,
          receipt: m.receipts ? (m.readBy || []).filter(id => id !== m.from) : []
        };
      })
    };
  }

  function markRead(db, user, threadId) {
    let changed = 0;
    for (const m of list(db)) {
      if (m.thread !== threadId) continue;
      if (!mayRead(db, user, m)) continue;
      if (!(m.readBy || []).includes(user.id)) { m.readBy = [...(m.readBy || []), user.id]; changed++; }
    }
    if (changed && typeof DB !== 'undefined' && DB.save) DB.save();
    return { ok: true, changed };
  }

  /* An attachment is read through the document store, not from the message. */
  function attachment(db, user, messageId, attachmentId) {
    const m = list(db).find(x => x.id === messageId);
    if (!m) return fail('No such message.', 'mail_missing', 404);
    if (!mayRead(db, user, m)) return fail('That message is not addressed to you.', 'mail_not_addressed', 403);
    const a = (m.attachments || []).find(x => x.id === attachmentId);
    if (!a) return fail('That attachment is not on this message.', 'mail_no_attachment', 404);
    /* The message grants no access to the document itself. The record's own
       reader decides, on the patient-scoping rules it already applies — an
       attachment is a pointer, and a pointer is not a permission. */
    let readable = null;
    try { readable = (typeof repo !== 'undefined' && repo.documents) ? repo.documents(user) : null; }
    catch (_e) { readable = null; }
    if (readable === null)
      return fail('The document store is not available, so the referenced file cannot be opened.', 'mail_store_unavailable', 503);
    const doc = readable.find(d => d && d.id === a.id);
    if (!doc)
      return fail('You may read the message but not the document it references. Open it from the patient record if you have access there.', 'mail_document_denied', 403);
    return { ok: true, document: doc, viaMessage: m.id, hashVerified: a.hash ? String(doc.hash || '') === a.hash : null };
  }

  /* --- tests/hooks ------------------------------------------------------- */
  function reset(db) { if (db) db[COLLECTION] = []; return true; }

  /* --- presentation ------------------------------------------------------ */
  function panel(user) {
    const db = DB.db;
    const ib = inbox(db, user);
    const head = `<div class="alert info" style="margin-bottom:14px">${ic('info', 16)}<div>
      <b>A CC cannot read what a BCC was sent</b>
      <span class="small">Blind recipients are stored apart from the visible ones and filtered on every read. Nobody who is not addressed can open a message — including an administrator, because administering mail is not the same as reading it. The visible recipient list is shown before you send.</span>
    </div></div>`;
    if (!ib.threads.length) {
      return card('Inbox', head + emptyState('No mail addressed to you', 'Messages sent to you directly, on CC, or on BCC appear here. Nothing in the workspace can reveal a blind recipient to you.', 'mail'), { sub: 'To, CC and BCC handled separately' });
    }
    const rows = ib.threads.map(t => ({
      ...t,
      fromName: (accountById(db, t.from) || {}).name || t.from,
      unread: t.unread
    }));
    return card('Inbox', head + table([
      { label: '', cls: 'act', render: r => r.unread ? badge(String(r.unread), 'b-crit', 'nodot') : '' },
      { label: 'From', render: r => `<b class="small">${esc(r.fromName)}</b>${r.count > 1 ? `<span class="xs muted" style="display:block">${r.count} messages</span>` : ''}` },
      { label: 'Subject', render: r => `<span class="small">${esc(r.subject)}</span>${r.youWereBlind ? `<span class="xs muted" style="display:block">you were a blind recipient on this</span>` : ''}${r.hiddenFromYou ? `<span class="xs" style="display:block;color:#92400e">${r.hiddenFromYou} recipient${r.hiddenFromYou === 1 ? ' is' : 's are'} hidden from you</span>` : ''}` },
      { label: 'To / CC', render: r => `<span class="xs">${esc(r.to.join(', ') || '—')}${r.cc.length ? `<span class="muted"> · cc ${esc(r.cc.join(', '))}</span>` : ''}</span>` },
      { label: 'Sent', cls: 'nowrap', render: r => `<span class="xs">${esc(typeof fmtDate === 'function' ? fmtDate(r.at) : r.at)}</span>` }
    ], rows, { compact: true }));
  }

  return {
    COLLECTION, addresses, mayRead, visibleAddresses, check, send, inbox, thread,
    markRead, attachment, reset, panel
  };
})();
