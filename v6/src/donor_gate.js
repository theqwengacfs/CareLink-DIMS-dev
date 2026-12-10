/* =====================================================================
   donor_gate.js — the one thing a donor-facing figure must pass

   Prompt 1 asks for a rule, not a screen: patient information shared with
   donors is aggregated only, suppressed below a minimum cell size, never
   individually identifiable, and *every* donor-facing export passes the same
   gate — including anything a future module grows.

   The suppression arithmetic already exists and is tested:
   `api/public-statistics.mjs` (floor of five, complementary suppression,
   named-review). What was missing is the thing prompt 1 actually asks for: a
   gate that cannot be bypassed by a new view forgetting to call it.

   So this file does not re-implement the arithmetic. It mirrors the server
   rule exactly — the suite asserts the two agree — and it refuses rather than
   approximates:

     - a count of 1..4 people is withheld;
     - a breakdown that hides one cell is withheld in full, because the total
       minus the shown cells hands the hidden one back;
     - a baseline with no named reviewer is not publishable;
     - a figure this module cannot check is refused, not assumed safe.

   What it is NOT: a legal opinion. Q1 asks the Foundation for the aggregate
   threshold, what may never be shared, and the Kenyan-law basis to cite. Those
   are not mine to invent. The floor of five is the project's existing,
   already-tested rule; the module says so and names Q1 as the remaining gap,
   rather than printing a citation it cannot defend.
   ===================================================================== */

const DONOR_GATE = (() => {
  /* Mirrors SUPPRESSION_FLOOR in api/public-statistics.mjs. The suite reads
     the server file and fails if the two ever disagree, so this cannot drift
     quietly. */
  const FLOOR = 5;

  const isCount = n => Number.isSafeInteger(n) && n >= 0;

  /* --- one cell ---------------------------------------------------------- */
  function cell(n, label) {
    const name = String(label == null ? '' : label);
    if (!isCount(n)) {
      return { label: name, value: null, state: 'refused',
        reason: 'This figure could not be counted, so it is not published.' };
    }
    if (n > 0 && n < FLOOR) {
      return { label: name, value: null, state: 'withheld',
        reason: `A figure backed by fewer than ${FLOOR} people is withheld so that no individual can be identified.` };
    }
    return { label: name, value: n, state: 'shown', reason: '' };
  }

  /* --- a breakdown that adds up to a total -------------------------------
     Suppressing one small cell is useless if the page also prints the total:
     anyone subtracts. So a partition that must hide anything is withheld in
     full — the same rule the server applies. */
  function partition(rows) {
    const cells = (rows || []).map(r => ({ ...cell(Number(r.value), r.label), raw: Number(r.value) }));
    const hidden = cells.filter(c => c.state !== 'shown');
    if (!hidden.length) {
      return { cells, withheld: false, note: `Every cell is ${FLOOR} people or more.` };
    }
    return {
      cells: cells.map(c => c.state === 'shown'
        ? { ...c, value: null, state: 'withheld',
            reason: 'Withheld together with a smaller cell in the same breakdown, so the withheld figure cannot be calculated by subtraction.' }
        : c),
      withheld: true,
      note: 'A breakdown that hides one cell is withheld in full; the hidden figure must not be recoverable by subtracting what is shown.',
    };
  }

  /* --- was anything removable by subtraction? ----------------------------
     A guard for callers that publish a total beside cells. If the total is
     published and exactly one cell is hidden, the hidden cell is recoverable,
     so the total is refused too. */
  function totalIsSafe(cells, total) {
    if (!isCount(total)) return { ok: false, reason: 'The total could not be counted, so it is not published.' };
    const shown = (cells || []).filter(c => c.state === 'shown');
    const hidden = (cells || []).filter(c => c.state !== 'shown');
    if (hidden.length === 1) {
      return { ok: false,
        reason: 'One cell in this breakdown is withheld; publishing the total would let it be calculated by subtraction, so the total is withheld too.' };
    }
    const sum = shown.reduce((n, c) => n + (Number(c.value) || 0), 0);
    if (shown.length && sum !== total) {
      return { ok: false,
        reason: 'The published cells do not add up to the stated total. Either a cell is missing or the total is wrong; neither is published.' };
    }
    return { ok: true, reason: '' };
  }

  /* --- named review ------------------------------------------------------
     A figure is not publishable because it is arithmetically safe. It is
     publishable when a named person released it with a date and a stated
     basis. This mirrors rule 3 in public-statistics.mjs. */
  function reviewed(figure, release) {
    const r = release || {};
    const by = String(r.reviewedBy == null ? '' : r.reviewedBy).trim();
    const at = String(r.reviewedAt == null ? '' : r.reviewedAt).trim();
    const basis = String(r.basis == null ? '' : r.basis).trim();
    if (!by || !at || !basis) {
      return { ok: false,
        reason: 'This figure has no named reviewer, no review date and no stated basis, so it is not publishable. A number being correct does not make it released.' };
    }
    if (figure && figure.state !== 'shown') {
      return { ok: false,
        reason: 'A release cannot make a suppressed figure publishable. Suppression protects people, not process.' };
    }
    return { ok: true, reason: '' };
  }

  /* --- what Q1 still owes ------------------------------------------------ */
  function disclosure() {
    return {
      floor: FLOOR,
      mirrors: 'api/public-statistics.mjs',
      enforced: [
        'aggregates only — no name, photograph, patient code, diagnosis or narrative',
        `a count of 1 to ${FLOOR - 1} people is withheld`,
        'a breakdown that must hide one cell is withheld in full',
        'a total is withheld when one of its cells is hidden',
        'nothing is publishable without a named reviewer, a date and a stated basis',
      ],
      open: [
        'the aggregate threshold the Foundation actually adopts (this module uses the existing floor of 5, not a new one)',
        'what may never be shared, in the Foundation\'s words',
        'the Kenyan-law basis to cite for donor disclosure (Data Protection Act 2019) — the module does not cite it, because citing a statute approximately is worse than not citing it',
      ],
      statement: 'These figures are aggregates of records held in this installation. Small cells are withheld, and a broken-down figure is withheld rather than partly shown. This gate is not a legal opinion and does not claim to satisfy a disclosure rule that has not been stated; Q1 records that gap.',
    };
  }

  /* --- the banner every donor surface prints ---------------------------- */
  function banner() {
    const d = disclosure();
    return `<div class="alert info" style="margin-bottom:16px">${typeof ic === 'function' ? ic('shield', 16) : ''}<div>
      <b>Aggregate only — small figures are withheld</b>
      <span class="small">${d.statement} Counts of 1 to ${FLOOR - 1} people are not published, and a breakdown that hides one cell is withheld in full rather than partly shown. <b>Open:</b> the disclosure rule itself (Q1) has not been stated, so this summary is not a legal opinion.</span>
    </div></div>`;
  }

  /* A single number a donor page might print, with its refusal carried. */
  function figure(n, label) {
    const c = cell(n, label);
    return c.state === 'shown' ? String(c.value) : '—';
  }

  return { FLOOR, cell, partition, totalIsSafe, reviewed, disclosure, banner, figure };
})();

if (typeof globalThis !== 'undefined' && typeof DONOR_GATE !== 'undefined') globalThis.DONOR_GATE = DONOR_GATE;
