/* ============================================================
   donor_gate.js — the one gate every donor-facing figure passes.

   Prompt 1 is not a screen. It is a rule: patient information shared with
   donors is aggregated only, suppressed below a minimum cell size, never
   individually identifiable, and every donor-facing export passes the same
   gate — including anything a future module grows.

   The defect this file exists to close: the donor report aggregated correctly
   but published raw counts, and a reader scoped to one ministry area received a
   single small cell describing a small, identifiable community — while the
   report's own text said "No patient is identifiable in this document."

   Three rules, in this order:

   1. Primary suppression. A count of people below the floor is never published,
      however it is labelled. Zero is published as zero: nobody is disclosed.

   2. Complementary suppression (differencing resistance). Hiding a small cell is
      useless if the same document publishes the total it belongs to, because
      anyone can subtract. A breakdown that must hide a cell is therefore
      withdrawn in full, and the total beside it is withdrawn too.

   3. Refusal over guessing. A figure that cannot be counted is absent with its
      reason. Nothing here invents a number, rounds one up, or publishes "0" in
      place of "unknown".

   The threshold is deliberate and stated in one place so that the donor report
   and the public portal cannot drift apart. Whether anything should be released
   at all, and the legal basis for doing so, remain the Foundation's decision
   (Q1) — this file only makes a release safe once given.
   ============================================================ */

/* 5, matching SUPPRESSION_FLOOR in api/public-statistics.mjs. Two different
   thresholds would be a way for one surface to disclose what the other hides. */
const DONOR_FLOOR = 5;

const donorCountable = n => Number.isSafeInteger(n) && n >= 0;

/* The floor is a guarantee, not a parameter. Every gate below accepts a floor
   so the caller can be explicit, but a floor weaker than DONOR_FLOOR is refused
   and the constant is used instead. Without this, `donorSuppress(3, 1)` would
   publish a count of three — and no current caller passes a floor only because
   none happens to. A guarantee that holds by luck of the call site is not one. */
function donorFloor(floor){
  const n = Number(floor);
  return Number.isFinite(n) && n >= DONOR_FLOOR ? Math.floor(n) : DONOR_FLOOR;
}

/* One cell. Returns a reason whenever it withholds, so a caller never has to
   invent wording and never renders a blank where an explanation belongs. */
function donorSuppress(n, requestedFloor = DONOR_FLOOR){
  const floor = donorFloor(requestedFloor);
  if(!donorCountable(n)){
    return { value:null, suppressed:true, reason:'This figure could not be counted, so it is not published.' };
  }
  if(n > 0 && n < floor){
    return { value:null, suppressed:true,
      reason:`Hidden because it rests on fewer than ${floor} people.` };
  }
  return { value:n, suppressed:false, reason:'' };
}

/* A whole breakdown. If any cell must be hidden the breakdown is withheld in
   full, because the visible cells plus the total would hand back the hidden one.
   Returns both the cells to render and whether the total may be published. */
function donorPartition(cells, requestedFloor = DONOR_FLOOR){
  const floor = donorFloor(requestedFloor);
  const rows = (cells || []).map(c => ({ ...c, ...donorSuppress(Number(c.value), floor) }));
  const hidden = rows.filter(r => r.suppressed);
  if(!hidden.length){
    return { cells:rows, withdrawn:false, hidden:0, totalPublishable:true,
      note:`Every figure is ${floor} people or more.` };
  }
  const withdrawn = hidden.length < 2;
  return {
    cells: withdrawn
      ? rows.map(r => r.suppressed ? r : {
          ...r, value:null, suppressed:true,
          reason:'Withheld together with a smaller figure in the same breakdown, so the hidden figure cannot be calculated by subtraction.' })
      : rows,
    withdrawn,
    hidden: withdrawn ? rows.length : hidden.length,
    totalPublishable:false,
    note: withdrawn
      ? 'This breakdown includes a figure that would identify a small group, so the breakdown is withheld in full and its total is not published; the rest could be subtracted from it.'
      : 'At least two figures are withheld, so no published figure can be subtracted to recover a hidden one.',
  };
}

/* The reach figures. These rest on the same register, so a small one hides the
   others by subtraction: they are published as one partition.

   Every input is a COUNT, never an array. A count that is not a countable
   integer is suppressed with a reason rather than coerced, because
   Number(someArray) is NaN and NaN silently became "0 withdrawn" the first time
   this was written. */
function donorReach({ total, active, discharged, withdrawn }, requestedFloor = DONOR_FLOOR){
  const floor = donorFloor(requestedFloor);
  const cells = [
    { key:'withdrawn',  label:'Care withdrawn or ended',          value:withdrawn },
    { key:'active',     label:'Currently receiving care',          value:active },
    { key:'discharged', label:'Discharged through the programme',  value:discharged },
  ].map(c => ({ key:c.key, label:c.label, ...donorSuppress(Number(c.value), floor) }));

  /* The register total is only a partition total when the three states account
     for every patient. Anything outside those states makes it a different
     figure, and it is withheld rather than asserted. */
  const accounted = Number(withdrawn) + Number(active) + Number(discharged);
  const sumMatchesRegister = donorCountable(accounted) && accounted === Number(total);
  const anyHidden = cells.some(c => c.suppressed);
  const totalPublishable = !anyHidden && sumMatchesRegister && donorCountable(Number(total));

  let totalReason = '';
  if (!donorCountable(Number(total))) {
    totalReason = 'This figure could not be counted, so it is not published.';
  } else if (anyHidden) {
    totalReason = 'Withheld together with the breakdown beside it, so no hidden figure can be recovered by subtraction.';
  } else if (!sumMatchesRegister) {
    totalReason = 'The register holds patients whose care status is not recorded, so the figures above do not account for everyone and the total is not published beside them.';
  }

  const hidden = cells.filter(c => c.suppressed);
  /* Differencing risk comes from the TOTAL, not from the cells. When the total
     is withheld (which it is whenever any state is hidden, or when the states
     do not account for the register), the remaining states can safely be
     published: nobody can recover the hidden one without the total. Withdrawing
     every sibling as well would hide the programme's real position for the sake
     of a number that is not shown anyway. */
  const withheldTotal = anyHidden || !sumMatchesRegister || !donorCountable(Number(total));
  return {
    cells,
    withdrew: false,
    hiddenCount: hidden.length,
    total: Number(total),
    totalPublishable: !withheldTotal,
    totalReason,
    note: withheldTotal
      ? (anyHidden
          ? `Figures resting on fewer than ${floor} people are withheld, and the programme total is withheld with them so that no hidden state can be recovered by subtraction.`
          : 'The programme total is withheld because the recorded care states do not account for every patient.')
      : `Every figure is ${floor} people or more, and the care states account for the whole register.`,
  };
}

/* Extra counts that stand alone (they are not implied by the reach figures).
   Each is suppressed independently; a suppressed one is shown as withheld. */
function donorStandalone(label, n, requestedFloor = DONOR_FLOOR, registerTotal = null){
  const floor = donorFloor(requestedFloor);
  const s = donorSuppress(Number(n), floor);
  /* A standalone figure that happens to equal the register total is the register
     total, whichever measure it is drawn from. "Care plans on file 42" beside a
     withheld programme total hands the reader the number the report just
     declined to publish - and the area breakdown beside it is then recoverable
     by subtraction. Leak 42, open until v6.11.50 and caught by v6126, which had
     been red since before the A4 work began. */
  if(registerTotal !== null && Number(n) === Number(registerTotal) && Number(registerTotal) > 0){
    return { label, suppressed:true, value:null,
      reason:`Withheld: it equals the register total, which this report does not publish beside its area breakdown.` };
  }
  return { label, ...s };
}

/* Support quantities are aggregates of items, not counts of people, so they do
   not describe a small group of individuals. They are still withheld when the
   number of people behind them is itself too small, because "3 bags to 2 people"
   names those two people. `supportRecipients` is that count. */
function donorSupportPublishable(supportRecipients, requestedFloor = DONOR_FLOOR){
  const floor = donorFloor(requestedFloor);
  const s = donorSuppress(Number(supportRecipients), floor);
  return s.suppressed
    ? { publishable:false, reason:'Withheld because the number of people receiving this support is too small to describe without identifying them.' }
    : { publishable:true, reason:'' };
}

/* The classification a donor document carries. It says what the gate did, so a
   reader is never asked to trust a claim the code did not enforce. */
function donorClassification(withheld){
  return withheld ? 'Donor-facing (small-group figures withheld)' : 'Donor-facing (approved)';
}

/* A withheld figure in an exported file.
   A CSV has no page around it: there is no footnote to read, and an empty cell
   is summed as zero by every spreadsheet that opens it. An export therefore
   writes the same band the screen writes, and a numeric column that has one
   withheld row is marked in the header rather than silently spending the
   column. Callers pass the already-gated cell, so the export cannot disagree
   with the report it was exported from. */
const DONOR_CSV_BAND = 'Fewer than 5';
function donorCsvCell(cell){
  if(!cell) return '';
  if(!cell.suppressed) return cell.value;
  return /fewer than/i.test(cell.reason || '') ? DONOR_CSV_BAND : 'Withheld';
}
/* True when any row withheld this column, so the header can say so. */
function donorCsvColumnWithheld(rows, key){
  return (rows || []).some(r => r && r.cells && r.cells[key] && r.cells[key].suppressed);
}

/* A financial record names the patient it belongs to. A reader may see that
   name only where the reader could open the record itself - the same four
   questions repo.patient() asks, in the same order.

   This exists because those questions were being answered inline, and answered
   differently in different places. The finance officer's reconciliation queue
   printed patient names straight out of the register, while the cost ledger
   beside it withheld the same patients' names: two surfaces, one account, and a
   disagreement about what that account is entitled to. Leak 18.

   Not a suppression: where the reader may open the record, the name appears. */
function donorMayNamePatient(user, patient){
  try {
    if(!patient || !patient.id) return false;
    if(typeof RBAC==='undefined' || typeof repo==='undefined') return false;
    if(!RBAC.has(user,'patient.list')) return false;
    if(!RBAC.has(user,'patient.view.basic')) return false;
    if(!RBAC.patientVisible(user, patient)) return false;
    return RBAC.can(user,'patient.view.basic',{countyId:patient.countyId, areaId:patient.areaId}).ok !== false;
  } catch(_e){ return false; }
}

/* The printable identity of a patient on a surface that may list records the
   reader cannot open. Returns the CareLink code where the reader could open the
   record, and a plain statement where they could not - so a finding can still
   be counted, and the reader is told why it is not named.

   This exists because the data-quality layer writes identifiers into *prose*.
   `LOM-NYA-1001 has no assessment intake date` is a sentence, and a detector
   that matches patient names cannot see a code inside a sentence. Leak 20. The
   two producers - insight6.scan() and dq6_rules.scan() - now both ask here. */
function donorPatientLabel(user, patient){
  try {
    if(donorMayNamePatient(user, patient)) return (patient && patient.code) || 'Patient';
    return 'A record you cannot open';
  } catch(_e){ return 'A record you cannot open'; }
}
