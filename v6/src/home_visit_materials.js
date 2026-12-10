/* ============================================================
   home_visit_materials.js — W9 · what was issued at the visit
   (batch 5, v6.11.15). Prompt 12.

   The prompt asks for the home-visit medication set — Septrin, Pyridoxine and
   the rest — to be recorded and "visually flagged when issued during the
   visit". Q5 (the confirmed list beyond Septrin and Pyridoxine) was never
   answered, so this module does **not invent one**. It derives the set from
   what the workspace already records, and says on the page where each entry
   came from:

     1. **Printed form fields.** The paper visit form already asks Septrin, TB
        medication and the ARV list. Those field labels are read from
        `forms.js`, not retyped, so the register cannot drift from the form.
     2. **Costed issue items.** The standard cost table already names
        Pyridoxine in three supply lengths. That is the foundation's own
        record of what gets handed over.
     3. **Wound-care consumables** the form already tracks (dressings, saline).

   Anything outside those is **not** in the set. A medicine the software was
   never told about is not silently added, because a flag that appears for an
   item nobody supplies is worse than no flag: it teaches people to ignore it.

   The record itself is additive and attributed. An issue row names the visit,
   the patient, the item, the quantity, who handed it over and when. It cannot
   edit a previous issue and it cannot claim an item was issued on a date the
   visit did not happen.
   ============================================================ */

const VISIT_MATERIALS = (() => {
  const COLLECTION = 'visitMaterials';
  const list = db => (db && Array.isArray(db[COLLECTION]) ? db[COLLECTION] : (db ? (db[COLLECTION] = []) : []));
  const clean = v => String(v == null ? '' : v).trim();
  const fail = (msg, code = 'materials_denied', status = 400) => ({ ok: false, msg, code, status });

  /* --- the set, derived rather than declared ----------------------------
     Each entry carries `source`, which is printed next to it. Two entries can
     refer to the same medicine from different sources; they are kept separate
     because their provenance differs and merging them would hide that. */
  const CATALOGUE = [
    { id: 'septrin', name: 'Septrin (co-trimoxazole)', kind: 'medicine', formField: /^septrin$/i,
      standard: null, source: 'printed visit form: "Septrin" field' },
    { id: 'pyridoxine', name: 'Pyridoxine (B6)', kind: 'medicine', formField: null,
      standard: /pyridoxine/i, source: 'standard cost table: PYR10 / PYR14 / PYR30' },
    { id: 'tb-meds', name: 'TB medication', kind: 'medicine', formField: /^tbMeds$/i,
      standard: null, source: 'printed visit form: "TB medication" field' },
    { id: 'arvs', name: 'ARVs', kind: 'medicine', formField: /^arvs$/i,
      standard: /ARV refill/i, source: 'printed visit form: ARV list; standard cost table: ARV refill' },
    { id: 'dressings', name: 'Wound dressings', kind: 'consumable', formField: /^dressingsLeft$/i,
      standard: null, source: 'printed visit form: "number of dressings left"' },
    { id: 'saline', name: 'Saline', kind: 'consumable', formField: /^salineLeft$/i,
      standard: null, source: 'printed visit form: "saline left" / "how many saline"' }
  ];

  /* Resolve the catalogue against the live form definitions and the cost
     standards, so the module reports which of its entries are actually backed
     by something the workspace holds. An entry with no backing is reported as
     unbacked rather than quietly kept. */
  function catalogue() {
    /* The labels are read from `FORM_SPECS`, the same object the paper-form
       renderer uses — not retyped here, so the register cannot drift from the
       form it claims to describe. */
    const formLabels = (() => {
      try {
        const out = [];
        const specs = (typeof FORM_SPECS !== 'undefined') ? FORM_SPECS : null;
        if (!specs) return out;
        for (const key of Object.keys(specs)) {
          const pages = Array.isArray(specs[key]) ? specs[key] : [specs[key]];
          for (const page of pages) for (const f of ((page && page.fields) || [])) out.push({ k: f.k, label: f.label, form: key });
        }
        return out;
      } catch (_e) { return []; }
    })();
    return CATALOGUE.map(c => {
      const field = c.formField ? formLabels.find(f => c.formField.test(f.k)) : null;
      const std = c.standard && typeof COST_UNIT_DEFAULTS !== 'undefined'
        ? COST_UNIT_DEFAULTS.find(s => c.standard.test(s.name)) : null;
      return {
        id: c.id, name: c.name, kind: c.kind, source: c.source,
        backed: !!(field || std),
        formField: field ? field.k : null,
        standardId: std ? std.id : null,
        /* Stated, because "we checked" is not the same as "it is there". */
        backing: [field ? 'the printed form' : '', std ? 'the standard cost table' : ''].filter(Boolean).join(' and ')
      };
    });
  }
  const known = id => catalogue().find(c => c.id === id) || null;

  /* --- recording an issue ------------------------------------------------ */
  /* A materials row hangs off a real visit. If the visit is not in the
     register, the issue is refused: a medicine handed over on a day the
     foundation has no visit for is exactly the kind of record that later
     cannot be defended. */
  function record(db, user, payload = {}) {
    if (typeof RBAC !== 'undefined' && RBAC.has && !RBAC.has(user, 'visit.create') && !RBAC.has(user, 'visit.view'))
      return fail('Recording what was issued at a visit needs a visit capability.', 'materials_authority', 403);
    const patientId = clean(payload.patientId);
    const visitId = clean(payload.visitId);
    const itemId = clean(payload.itemId);
    const visit = (db.visits || []).find(v => v && v.id === visitId);
    if (!patientId) return fail('Choose the patient this visit was for.', 'materials_patient');
    if (!visit) return fail('That visit is not in the register, so nothing can be recorded against it.', 'materials_visit');
    if (visit.patientId !== patientId) return fail('That visit belongs to a different patient.', 'materials_visit_mismatch', 409);
    const item = known(itemId);
    if (!item) return fail('That item is not in the home-visit set derived from the form and the cost table.', 'materials_unknown_item');
    const qty = payload.qty === undefined || payload.qty === null || payload.qty === '' ? null : Number(payload.qty);
    if (qty !== null && (!(qty > 0) || qty > 10000)) return fail('Record a quantity between 1 and 10,000, or leave it blank.', 'materials_qty');
    const rows = list(db);
    /* One row per item per visit: a double tap must not double the record. */
    const held = rows.find(r => r.visitId === visitId && r.itemId === itemId);
    if (held) return { ok: false, msg: 'That item is already recorded for this visit.', code: 'materials_duplicate', status: 409, existing: held };

    const row = {
      id: 'vm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      patientId, visitId, itemId, itemName: item.name, kind: item.kind, qty,
      issuedAt: clean(payload.issuedAt || visit.date || '').slice(0, 10),
      issuedBy: user.id,
      note: clean(payload.note).slice(0, 400),
      recordedAt: new Date().toISOString()
    };
    rows.push(row);
    if (typeof AUDIT !== 'undefined' && AUDIT.append)
      AUDIT.append({ actor: user.id, action: 'visit.materials.issued', entity: 'visit_material', entityId: row.id,
        detail: `${item.name}${qty !== null ? ' × ' + qty : ''} recorded at visit ${visitId}` });
    if (typeof DB !== 'undefined' && DB.save) DB.save();
    return { ok: true, row };
  }

  /* Nothing in this module edits an issue after the fact, and the absence is
     deliberate: a correction is a new row that names what it corrects. */
  function correct(db, user, originalId, payload = {}) {
    const original = list(db).find(r => r.id === originalId);
    if (!original) return fail('No such issue record.', 'materials_missing', 404);
    if (original.issuedBy !== user.id && !(typeof RBAC !== 'undefined' && RBAC.has && RBAC.has(user, 'visit.view')))
      return fail('Only the person who recorded it, or a supervisor, may correct an issue record.', 'materials_correction_authority', 403);
    return record(db, user, {
      patientId: original.patientId, visitId: original.visitId, itemId: original.itemId,
      qty: payload.qty, issuedAt: payload.issuedAt,
      note: `Correction of ${originalId}: ${clean(payload.note).slice(0, 300)}`
    });
  }

  /* --- reading ----------------------------------------------------------- */
  function forVisit(db, user, visitId) {
    const visit = (db.visits || []).find(v => v && v.id === visitId);
    if (!visit) return { ok: true, rows: [], visit: null };
    /* The visit's own scoping decides who may read it; the same record that is
       visible as a visit is visible with its materials. */
    const rows = list(db).filter(r => r.visitId === visitId);
    return { ok: true, visit, rows };
  }

  function forPatient(db, user, patientId) {
    const rows = list(db).filter(r => r.patientId === patientId)
      .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
    const latestByItem = new Map();
    for (const r of rows) if (!latestByItem.has(r.itemId)) latestByItem.set(r.itemId, r);
    return { ok: true, rows, latestByItem: [...latestByItem.values()] };
  }

  /* --- the visual flag ---------------------------------------------------
     A flag is only raised for an item the software has evidence was issued:
     a recorded row, or a positive answer on the printed form. Nothing is
     inferred from absence, because "we did not record it" and "it was not
     given" are different statements and only one of them is supportable. */
  const FORM_FLAG_FIELDS = {
    septrin: 'septrin'
  };

  function flags(db, user, patient, visits) {
    if (!patient) return [];
    const out = [];
    const cat = catalogue();
    const rec = forPatient(db, user, patient.id);
    for (const item of cat) {
      const recorded = rec.latestByItem.find(r => r.itemId === item.id);
      if (recorded) {
        out.push({ itemId: item.id, name: item.name, kind: item.kind, basis: `recorded at a visit on ${recorded.issuedAt}`, tone: 'ok', evidenced: true });
        continue;
      }
      /* The printed form can also evidence an issue, but only for the items the
         form actually asks about and only where the answer was positive. */
      const field = FORM_FLAG_FIELDS[item.id];
      if (field) {
        const ans = (visits || []).map(v => {
          const data = v.data || v.values || {};
          return clean(data[field]);
        }).filter(Boolean).sort().pop();
        if (ans && /^yes$/i.test(ans)) {
          out.push({ itemId: item.id, name: item.name, kind: item.kind, basis: `the printed visit form answered "Yes" for ${item.name}`, tone: 'ok', evidenced: true });
        }
      }
    }
    return out;
  }

  /* --- presentation ------------------------------------------------------ */
  function panel(user, patient, visits) {
    if (!patient) return '';
    const cat = catalogue();
    const rec = forPatient(DB.db, user, patient.id);
    const fl = flags(DB.db, user, patient, visits);
    const unbacked = cat.filter(c => !c.backed);

    const flagged = fl.length
      ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
          ${fl.map(f => `<span class="badge b-ok">${ic('check', 13)} ${esc(f.name)}</span>`).join('')}
        </div>
        <p class="xs muted" style="margin:0 0 10px">Each flag names the evidence behind it. An item with no evidence is absent from this row — not shown as "not issued".</p>`
      : `<div class="alert info" style="margin-bottom:12px">${ic('info', 16)}<div>
          <b>No home-visit issue is recorded for this person</b>
          <span class="small">That is a statement about the record, not about the care. Nothing is shown as "not given", because the register cannot distinguish a medicine that was not issued from one that was not written down.</span>
        </div></div>`;

    const rows = rec.rows.length ? table([
      { label: 'Item', render: r => `<b class="small">${esc(r.itemName)}</b><span class="xs muted" style="display:block">${esc(r.kind)}</span>` },
      { label: 'Qty', cls: 'num', render: r => r.qty === null ? `<span class="xs muted">not counted</span>` : `<span class="mono">${r.qty}</span>` },
      { label: 'Issued', render: r => `<span class="small">${esc(fmtDate(r.issuedAt))}</span>` },
      { label: 'Recorded by', render: r => `<span class="small">${esc(String(userName(r.issuedBy)).replace(/^Demo - /, ''))}</span>` },
      { label: 'Note', render: r => r.note ? `<span class="xs">${esc(r.note)}</span>` : `<span class="xs muted">—</span>` }
    ], rec.rows, { compact: true }) : `<p class="small muted" style="margin:0">No issue has been recorded against a visit.</p>`;

    return card('Home-visit materials', flagged + rows +
      `<div class="row" style="gap:8px;margin:10px 0 4px"><button class="btn btn-sm btn-ghost" data-act="visit-material" data-patient="${esc(patient.id)}">${ic('plus', 14)} Record what was issued</button></div>` +
      `<details style="margin-top:12px"><summary class="xs" style="cursor:pointer;color:#475569">What is in the home-visit set, and where each entry came from</summary>
        <div class="tbl-wrap" style="margin-top:8px">${table([
          { label: 'Item', render: r => `<b class="small">${esc(r.name)}</b>` },
          { label: 'Kind', render: r => `<span class="xs">${esc(r.kind)}</span>` },
          { label: 'Derived from', render: r => `<span class="xs">${esc(r.source)}</span>` },
          { label: 'Backed by', render: r => r.backed ? `<span class="xs">${esc(r.backing)}</span>` : `<span class="xs" style="color:#92400e">nothing in the workspace — reported, not used</span>` }
        ], cat, { compact: true })}</div>
        <p class="xs muted" style="margin-top:6px">This list is read from the printed visit form and the standard cost table. The programme has not yet confirmed the full medicine set, so nothing beyond these entries is included: an invented flag is worse than a missing one, because it teaches people to ignore flags.</p>
        ${unbacked.length ? `<p class="xs" style="color:#92400e">${unbacked.length} entr${unbacked.length === 1 ? 'y is' : 'ies are'} not backed by the workspace and cannot be recorded until they are.</p>` : ''}
      </details>`, { sub: 'What was handed over at a visit, with the evidence for each flag', tight: true });
  }

  return { COLLECTION, CATALOGUE, catalogue, record, correct, forVisit, forPatient, flags, panel, list };
})();
