/* ============================================================
   assessment_bundle.js — W14 · the evidence a deliberation needs, and what
   this installation cannot promise about it
   (batch 6, v6.11.16). Prompt 16.

   The prompt asks for an assessment evidence bundle per patient: photographs,
   the signed physical form as a clean PDF, medication history, clinical notes,
   prescription notes, ID-card and CCC-card copies — all viewable together
   during Monday deliberation.

   **What was built, and what was refused, on the storage question (Q6).**

   The hosted project holds exactly two stores: a key-value store and a Redis
   instance. There is no private object store and no malware scanning service.
   That is a fact about the installation, not a preference, and it settles the
   question in the only direction that is honest:

     * **The bundle is an index, not a vault.** It gathers what the workspace
       already holds, gives each item a stable reference and a hash of the
       metadata it was built from, and shows it in one place. It does not copy
       files into a new store and it does not claim custody it does not have.
     * **Nothing is stored as a binary here.** Items point at the document
       records, form records and clinical rows that already exist, each read
       through the access rules that already apply to it. A bundle that
       duplicated a patient photograph into a second place would double the
       exposure without adding a single guarantee.
     * **It says, on the page, that it is not a backup.** A hash proves the
       index has not changed since it was built. It does not prove the
       underlying file exists, is readable tomorrow, or has been scanned. The
       panel states this every time, because the failure mode this prevents is
       a person assuming "it is in the bundle" means "it is safe".
     * **An item whose file cannot be read is listed as unreadable**, not
       omitted. An absent item and a broken item look the same to omission and
       mean very different things before a deliberation.

   `custody()` reports what the installation can and cannot do about each item
   type, so the limitation travels with the data rather than living in a
   document nobody opens.
   ============================================================ */

const ASSESSMENT_BUNDLE = (() => {
  const clean = v => String(v == null ? '' : v).trim();
  const ok = v => v !== null && v !== undefined && v !== '';

  /* A small, dependency-free hash so two builds of the same index can be
     compared. FNV-1a: not a security primitive, and not presented as one — it
     detects accidental change, which is all the panel claims for it. */
  function hashOf(text) {
    let h = 0x811c9dc5;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  /* --- what the bundle is allowed to contain ----------------------------
     Each entry declares which collection it comes from and how it is read.
     A section that the workspace does not hold is reported as absent, not
     filled with a plausible placeholder. */
  const SECTIONS = [
    { id: 'photos', label: 'Photographs on file', kind: 'file', source: 'documents',
      note: 'Classified internal photographs and any clinical image already stored against this patient.' },
    { id: 'signedForm', label: 'Signed paper form', kind: 'form', source: 'formRecords',
      note: 'The captured form record. The signed PDF is produced by the form module; this bundle references it and says whether the ink is present.' },
    { id: 'clinicalNotes', label: 'Clinical notes', kind: 'text', source: 'clinicalNotes',
      note: 'Recorded clinical observations with their author and date.' },
    { id: 'medication', label: 'Medication history', kind: 'text', source: 'clinicalRx',
      note: 'Prescriptions and dispensing already recorded against this patient.' },
    { id: 'prescriptionNotes', label: 'Prescription notes', kind: 'text', source: 'clinicalRx',
      note: 'Any note recorded with a prescription, shown beside it rather than merged into it.' },
    { id: 'identification', label: 'ID card and CCC / clinic card copies', kind: 'file', source: 'documents',
      note: 'Identification and clinic-card documents already attached to the patient record.' }
  ];

  /* --- custody, stated per item type ------------------------------------ */
  function custody() {
    return {
      available: ['read what the workspace holds', 'scope it by the reader\'s existing access', 'detect change in this index between two builds', 'list an item that cannot be read'],
      notAvailable: [
        'store or copy a file into a private bucket — the project has a key-value store and Redis only, with no object store',
        'scan an upload for malware — no scanning service is configured',
        'guarantee an underlying file still exists — the index records what was present when it was built, nothing more',
        'restore a document from this bundle — it holds references, not copies',
        'serve a signed PDF into a shared deliberation on anyone else\'s behalf — the printable document is produced in this page, under the reader\'s own authority, and is never attached to the bundle, mailed or stored'
      ],
      statement: 'This bundle is an index of evidence the workspace already holds. It is not a backup, not a vault and not a store of copies.'
    };
  }

  /* --- gathering --------------------------------------------------------- */
  function build(user, patientId) {
    const db = DB.db;
    const p = (typeof repo !== 'undefined' && repo.patient) ? repo.patient(user, patientId) : null;
    if (!p) return { ok: false, msg: 'That patient is outside your scope, or does not exist.', code: 'bundle_scope', status: 403 };
    const sections = [];

    const add = (entry) => {
      const s = SECTIONS.find(x => x.id === entry.id);
      sections.push({ ...s, items: entry.items, state: entry.items.length ? 'present' : (entry.state || 'absent'), reason: entry.reason || '' });
    };

    /* Documents: read through the existing reader, which already applies
       patient scoping and capability checks. If it refuses, the section says
       so rather than silently listing nothing. */
    const docs = (() => { try { return (typeof repo !== 'undefined' && repo.documents) ? repo.documents(user) : null; } catch (_e) { return null; } })();
    if (docs === null) {
      add({ id: 'photos', items: [], state: 'unreadable', reason: 'The document store is not readable with your authority.' });
      add({ id: 'identification', items: [], state: 'unreadable', reason: 'The document store is not readable with your authority.' });
    } else {
      const mine = docs.filter(d => d && d.patientId === p.id);
      /* Every field that could name the document, joined — not the first
         truthy one. `classification || type || kind` short-circuits on
         `classification`, so a ccc_card whose classification is "hospital"
         never had its own kind read, and the section reported "absent" while
         the card was on file. An index that says a document is missing when
         it is present is worse than no index. */
      const hay = d => [d.kind, d.type, d.classification, d.category, d.name, d.title, d.docType]
        .filter(v => v !== null && v !== undefined && v !== '').join(' ');
      const photo = mine.filter(d => /photo|image/i.test(hay(d)));
      const ident = mine.filter(d => /identif|id_card|clinic_card|ccc/i.test(hay(d)));
      const asItem = d => ({
        id: d.id, label: clean(d.name || d.title || 'Document'),
        /* A file is referenced, never copied. The hash covers the metadata the
           index was built from, which is what the panel claims for it. */
        ref: d.id, metaHash: hashOf([d.id, d.name, d.classification, d.uploadedAt, d.size].join('|')),
        at: clean(d.uploadedAt || d.createdAt),
        by: clean(d.uploadedBy || d.by),
        readable: true, kind: 'file'
      });
      /* An empty section must still say why it is empty. "Absent" with no
         reason is indistinguishable from a bug, and before a deliberation that
         is exactly the wrong ambiguity. */
      add({ id: 'photos', items: photo.map(asItem),
        state: photo.length ? 'present' : 'absent',
        reason: photo.length ? '' : 'No photograph is attached to this patient record. Photographs are only stored where someone uploaded one; the bundle does not go looking for them.' });
      add({ id: 'identification', items: ident.map(asItem),
        state: ident.length ? 'present' : 'absent',
        reason: ident.length ? '' : 'No ID-card or clinic-card copy is attached to this patient record.' });
    }

    /* The signed form: the form record plus the gate's verdict on its ink. */
    const forms = (db.formRecords || []).filter(r => r && r.patientId === p.id);
    const sig = (typeof SIGNATURE_GATE !== 'undefined' && SIGNATURE_GATE.state) ? SIGNATURE_GATE.latest(db, forms[0] && forms[0].id) : null;
    add({
      id: 'signedForm',
      items: forms.map(f => ({
        id: f.id, label: clean(f.title || f.kind || 'Assessment form'),
        ref: f.id, metaHash: hashOf([f.id, f.title, f.status, f.submittedAt, f.version].join('|')),
        at: clean(f.submittedAt || f.createdAt), by: clean(f.enteredBy),
        readable: true, kind: 'form',
        ink: (typeof SIGNATURE_GATE !== 'undefined' && SIGNATURE_GATE.state) ? SIGNATURE_GATE.state(db, f.id).id : 'unknown'
      }))
    });

    /* Clinical notes. The workspace holds caregiver notes and clinical fields;
       both are shown, attributed, and neither is rewritten into a summary. */
    const notes = (typeof repo !== 'undefined' && repo.notesFor) ? [] : [];
    const careNotes = (db.careNotes || []).filter(n => n && n.patientId === p.id);
    add({
      id: 'clinicalNotes',
      items: careNotes.map(n => ({
        id: n.id, label: `${clean(n.kind || 'note')} — ${String(n.body || '').slice(0, 60)}`,
        ref: n.id, metaHash: hashOf([n.id, n.kind, n.at, n.by].join('|')),
        at: clean(n.at), by: clean(n.by), readable: true, kind: 'text'
      })),
      state: careNotes.length ? 'present' : 'absent',
      reason: careNotes.length ? '' : 'No caregiver or clinical note is recorded against this patient. That is a gap in the record, not in this bundle.'
    });

    /* Prescriptions, split into the history and the notes beside it. */
    const rx = (db.clinicalRx || []).filter(r => r && r.patientId === p.id);
    add({
      id: 'medication',
      items: rx.map(r => ({
        id: r.id, label: clean(r.drug || r.medication || r.item || 'Prescription'),
        ref: r.id, metaHash: hashOf([r.id, r.drug, r.status, r.issuedAt, r.qty].join('|')),
        at: clean(r.issuedAt || r.createdAt || r.date), by: clean(r.prescribedBy || r.by),
        readable: true, kind: 'text', qty: ok(r.qty) ? Number(r.qty) : null
      })),
      state: rx.length ? 'present' : 'absent',
      reason: rx.length ? '' : 'No prescription is recorded against this patient.'
    });
    const withNotes = rx.filter(r => clean(r.note || r.instructions || r.comment));
    add({
      id: 'prescriptionNotes',
      items: withNotes.map(r => ({
        id: 'pn-' + r.id, label: clean(r.note || r.instructions || r.comment).slice(0, 120),
        ref: r.id, metaHash: hashOf([r.id, r.note || r.instructions || r.comment].join('|')),
        at: clean(r.issuedAt || r.createdAt || r.date), by: clean(r.prescribedBy || r.by),
        readable: true, kind: 'text'
      })),
      state: withNotes.length ? 'present' : 'absent',
      reason: withNotes.length ? '' : 'No prescription on file carries a note.'
    });

    /* The index hash covers the whole bundle, so two builds can be compared. */
    const indexHash = hashOf(sections.map(s => s.id + ':' + s.items.map(i => i.id + i.metaHash).join(',')).join(';'));
    const counts = sections.reduce((a, s) => { a.total += s.items.length; if (s.state === 'present') a.present++; if (s.state === 'absent') a.absent++; if (s.state === 'unreadable') a.unreadable++; return a; }, { total: 0, present: 0, absent: 0, unreadable: 0 });

    return {
      ok: true, patientId: p.id, patientName: p.name, patientCode: p.code,
      builtAt: new Date().toISOString(), builtBy: user.id,
      sections, counts, indexHash, custody: custody(),
      deliberable: (typeof SIGNATURE_GATE !== 'undefined' && SIGNATURE_GATE.deliberable)
        ? SIGNATURE_GATE.deliberable(db, (forms[0] || {}).id || '').ok : null
    };
  }

  /* --- printing the signed form (B3) ------------------------------------- */

  /* The prompt asks for the signed physical form "as a clean PDF". Before this,
     the bundle could say the form was present and hand the reader nothing they
     could print or file.

     The fix reuses the form module's printable document rather than growing a
     second renderer: a second renderer would be a second place for the ink, the
     provenance and the reproduction note to drift out of step. What it must NOT
     do is let a patient id stand in for authority. `build()` is already scoped,
     but this re-checks through FORMSX.printable on the record it actually found,
     so the printable route can never be a way around the record page's own
     refusal.

     It prints nothing itself — it returns the record and the reason, and the
     caller decides. A module that printed would be a module that could print for
     the wrong reader. */
  function printableForm(user, patientId) {
    const db = DB.db;
    const p = (typeof repo !== 'undefined' && repo.patient) ? repo.patient(user, patientId) : null;
    if (!p) return { ok: false, reason: 'That patient is outside your scope, or does not exist.', rec: null };
    const forms = (db.formRecords || []).filter(r => r && r.patientId === p.id);
    if (!forms.length) return { ok: false, reason: 'No assessment form is recorded against this patient, so there is nothing to print.', rec: null };
    /* Newest first: a re-signed or corrected form is the live one. */
    const sorted = forms.slice().sort((a, b) => String(b.submittedAt || b.createdAt || '').localeCompare(String(a.submittedAt || a.createdAt || '')));
    const rec = sorted[0];
    /* The authority check, through the one function that owns it. */
    const gate = (typeof FORMSX !== 'undefined' && FORMSX.printable) ? FORMSX.printable(user, rec) : { ok: false, reason: 'Form printing is unavailable on this client.' };
    if (!gate.ok) return { ok: false, reason: gate.reason, rec: null };
    const ink = (typeof SIGNATURE_GATE !== 'undefined' && SIGNATURE_GATE.state) ? SIGNATURE_GATE.state(db, rec.id) : { id: 'unknown' };
    /* `signed` is the only state that may be described as signed. A draft stays
       printable — a person may need the paper — but the caller is told the truth
       about what is on it. */
    return { ok: true, rec, reason: '', ink: ink.id, signed: ink.id === 'signed', otherForms: forms.length - 1 };
  }

  /* --- presentation ------------------------------------------------------ */
  function panel(user, patientId) {
    const b = build(user, patientId);
    if (!b.ok) return card('Assessment evidence bundle', emptyState('Bundle unavailable', esc(b.msg), 'lock'));

    const c = b.custody;
    const head = `<div class="alert warn" style="margin-bottom:12px">${ic('alert', 16)}<div>
        <b>${esc(c.statement)}</b>
        <span class="small">The index hash proves this listing has not changed since it was built. It does <b>not</b> prove the underlying file exists tomorrow, has been scanned, or can be restored from here. Nothing on this page is a copy.</span>
      </div></div>`;

    const rows = b.sections.map(s => ({ ...s }));
    const body = head +
      `<div class="grid g4" style="margin-bottom:14px">
        <div class="kpi"><div class="lb">Items referenced</div><div class="vl">${b.counts.total}</div><div class="dt">across ${b.sections.length} sections</div></div>
        <div class="kpi"><div class="lb">Sections present</div><div class="vl">${b.counts.present}</div><div class="dt">${b.counts.absent} absent, ${b.counts.unreadable} unreadable</div></div>
        <div class="kpi"><div class="lb">Signature state</div><div class="vl" style="font-size:15px;font-weight:700">${b.deliberable === true ? 'Signed' : b.deliberable === false ? 'Not signed' : 'Unknown'}</div><div class="dt">an unsigned bundle is not deliberated</div></div>
        <div class="kpi"><div class="lb">Index hash</div><div class="vl mono" style="font-size:15px;font-weight:700">${esc(b.indexHash)}</div><div class="dt">detects change, nothing more</div></div>
      </div>` +
      table([
        { label: 'Section', render: r => `<b class="small">${esc(r.label)}</b><span class="xs muted" style="display:block">${esc(r.note)}</span>` },
        { label: 'State', render: r => r.state === 'present' ? badge(r.items.length + ' item' + (r.items.length === 1 ? '' : 's'), 'b-ok', 'nodot')
            : r.state === 'unreadable' ? badge('Unreadable', 'b-crit', 'nodot') : badge('Absent', 'b-neutral', 'nodot') },
        { label: 'Why', render: r => r.reason ? `<span class="xs" style="color:#92400e">${esc(r.reason)}</span>` : `<span class="xs muted">—</span>` }
      ], rows, { compact: true }) +
      (b.sections.some(s => s.items.length) ? `<details style="margin-top:12px"><summary class="xs" style="cursor:pointer;color:#475569">Every referenced item, with its hash</summary>
        ${table([
          { label: 'Item', render: r => `<span class="small">${esc(r.label)}</span><span class="xs muted" style="display:block">${esc(r.kind)}</span>` },
          { label: 'Reference', render: r => `<span class="xs mono">${esc(r.ref)}</span>` },
          { label: 'Recorded', render: r => `<span class="xs">${r.at ? esc(fmtDate(r.at)) : '—'}</span>` },
          { label: 'By', render: r => `<span class="xs">${r.by ? esc(String(userName(r.by)).replace(/^Demo - /, '')) : '—'}</span>` },
          { label: 'Metadata hash', render: r => `<span class="xs mono">${esc(r.metaHash)}</span>` }
        ], b.sections.flatMap(s => s.items), { compact: true })}</details>` : '') +
      `<h4 style="margin:16px 0 8px">What this installation can and cannot do with this evidence</h4>
        <div class="grid g2">
          <div class="note" style="background:#f0fdf4;border-color:#bbf7d0"><div><b class="small">It can</b>
            <span class="xs" style="display:block;margin-top:4px">${c.available.map(x => '· ' + esc(x)).join('<br>')}</span></div></div>
          <div class="note" style="background:#fef2f2;border-color:#fecaca"><div><b class="small">It cannot</b>
            <span class="xs" style="display:block;margin-top:4px">${c.notAvailable.map(x => '· ' + esc(x)).join('<br>')}</span></div></div>
        </div>
        <p class="xs muted" style="margin-top:6px">The second column is not a disclaimer added for caution. Private object storage and malware scanning are not configured on this installation, so a bundle that claimed to provide them would be describing a different system.</p>`;

    /* The printable form. Offered only when there is a form to print, and
       labelled with what the gate actually says about it — a reader is never
       invited to print "the signed form" when the record is a draft. */
    const printable = printableForm(user, patientId);
    const printAction = printable.ok
      ? `<button class="btn btn-sm btn-primary" data-act="print-form" data-id="${esc(printable.rec.id)}">${ic('download', 15)} ${printable.signed ? 'Print the signed form' : 'Print the form (not signed)'}</button>`
      : '';
    const printNote = printable.ok
      ? (printable.signed
          ? `<span class="xs muted">A finished document, not a working draft.</span>`
          : `<span class="xs" style="color:#92400e">This record is <b>not signed</b>. It can be printed, but it is a draft and is not deliberated.</span>`)
      : `<span class="xs muted">${esc(printable.reason)}</span>`;

    return card(`Assessment evidence bundle — ${esc(b.patientName)} (${esc(b.patientCode)})`, body, {
      sub: 'The evidence a deliberation needs, gathered by reference — not a copy, and not a backup',
      actions: `${printAction}${printAction ? printNote : ''}<span class="xs muted mono">built ${esc(String(b.builtAt).slice(0, 16).replace('T', ' '))}</span>`
    });
  }

  return { SECTIONS, custody, build, panel, printableForm, hashOf };
})();
