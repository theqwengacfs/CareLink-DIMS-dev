/* ============================================================================
   v6130-suppression-floor-cannot-be-weakened.js — the floor is a guarantee, not
   a setting.

   The defect this suite exists for, found by probing the API rather than reading
   the docs:

     api/public-statistics.mjs read the floor straight out of
     `settings.publicStatistics.floor` and handed it to the suppression rules.
     A stored value of 0, -1, or the string "0" therefore disabled suppression
     entirely, and a *released* figure published a count of THREE people.

     node -e "...floor:0..."  →  activeCaseload value: 3

   That is the worst kind of privacy defect: not a crash, not a missing feature,
   but a correct-looking page, correctly released by a named reviewer, that
   discloses an individual-level count because one stored number was lower than
   whoever wrote the page assumed.

   The client gate (v6/src/donor_gate.js) had the same shape and was safe only
   by luck: it accepts a floor argument, and no current caller passes one. A
   guarantee that holds because nobody has used the parameter yet is not a
   guarantee. Both now refuse a floor below the minimum.

   Nothing here changes what is published at the documented floor of 5. These
   assertions only prove that no stored value can weaken it.
   ========================================================================== */
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const REPO = path.resolve(__dirname, '..', '..');
const { makeCtx } = require('./dom');

/* A register with a three-person active caseload: the number that must never be
   published, whatever the settings say. */
function stateWith(floor, releases) {
  const patients = [];
  for (let i = 0; i < 40; i++) patients.push({ countyId: 'kisumu', status: 'discharged', dischargeOutcome: 'healthy' });
  for (let i = 0; i < 3; i++) patients.push({ countyId: 'kisumu', status: 'active' });
  const review = { reviewedBy: 'Named Reviewer', reviewedAt: '2026-12-01', basis: 'Counted for the suite.' };
  return {
    db: {
      patients, visits: [], users: [],
      settings: { publicStatistics: { floor, releases: releases || { activeCaseload: review, patientsDischargedHealthy: review } } },
    },
  };
}

(async () => {
  const P = await import(pathToFileURL(path.join(REPO, 'api', 'public-statistics.mjs')).href);

  console.log('\nThe server refuses a stored floor weaker than the minimum\n');

  ok('the documented floor is still five', P.SUPPRESSION_FLOOR === 5, String(P.SUPPRESSION_FLOOR));

  const weakenings = [0, -1, 1, 2, 4, '0', '1', '-3', 0.5, NaN];
  for (const weak of weakenings) {
    const r = P.computePublicStatistics(stateWith(weak), {});
    const active = r.figures.activeCaseload;
    ok(`a stored floor of ${JSON.stringify(weak)} cannot publish a count of three`,
      active.value === null,
      `published ${JSON.stringify(active.value)}`);
    ok(`a stored floor of ${JSON.stringify(weak)} still runs at the minimum`,
      r.suppressionFloor === P.SUPPRESSION_FLOOR,
      `ran at ${r.suppressionFloor}`);
  }

  console.log('\nA rejection is stated, never silent\n');

  const rejected = P.computePublicStatistics(stateWith(0), {});
  ok('the response says the stored setting was refused',
    rejected.floorPolicy.storedSettingRejected === true);
  ok('the response names the value it refused',
    /0/.test(rejected.floorPolicy.note), rejected.floorPolicy.note);
  ok('the response states the floor it actually ran at',
    /ran at 5/.test(rejected.floorPolicy.note), rejected.floorPolicy.note);
  ok('the minimum is reported beside the applied floor',
    rejected.floorPolicy.minimum === P.SUPPRESSION_FLOOR);

  const accepted = P.computePublicStatistics(stateWith(5), {});
  ok('a legitimate floor is not reported as rejected',
    accepted.floorPolicy.storedSettingRejected === false);

  console.log('\nA stronger floor is still honoured\n');

  const stronger = P.computePublicStatistics(stateWith(8), {});
  ok('a stored floor above the minimum is applied as written', stronger.suppressionFloor === 8);
  ok('a figure between the minimum and the stored floor stays withheld',
    stronger.figures.activeCaseload.value === null,
    'three active patients must not appear under a floor of eight');
  ok('the stronger floor is not described as a refusal',
    stronger.floorPolicy.storedSettingRejected === false);

  console.log('\nAn unreadable setting falls back rather than opening up\n');

  for (const junk of [null, undefined, '', 'abc', {}, []]) {
    const r = P.computePublicStatistics(stateWith(junk), {});
    ok(`a floor of ${JSON.stringify(junk)} falls back to the minimum`,
      r.suppressionFloor === P.SUPPRESSION_FLOOR && r.figures.activeCaseload.value === null);
  }

  const missing = P.computePublicStatistics({ db: { patients: [], visits: [], users: [], settings: {} } }, {});
  ok('absent settings do not disable suppression', missing.suppressionFloor === P.SUPPRESSION_FLOOR);
  const noState = P.computePublicStatistics({}, {});
  ok('an empty state does not disable suppression', noState.suppressionFloor === P.SUPPRESSION_FLOOR);

  console.log('\nThe client gate refuses a weakened floor too\n');

  const { run } = makeCtx({ setTimeout: () => 0 });
  run('DB.load();');

  for (const weak of [1, 0, -1, '1', '0', 2, 4]) {
    const out = JSON.parse(run(`JSON.stringify(donorSuppress(3, ${JSON.stringify(weak)}))`));
    ok(`donorSuppress(3, ${JSON.stringify(weak)}) still withholds`, out.suppressed === true && out.value === null,
      `published ${JSON.stringify(out.value)}`);
  }

  ok('the default floor still withholds a count of three',
    JSON.parse(run('JSON.stringify(donorSuppress(3))')).suppressed === true);
  ok('a count of five at the default floor is published',
    JSON.parse(run('JSON.stringify(donorSuppress(5))')).value === 5);
  ok('zero is still published as zero, because nobody is disclosed',
    JSON.parse(run('JSON.stringify(donorSuppress(0, 1))')).value === 0);
  ok('a stronger floor is honoured on the client too',
    JSON.parse(run('JSON.stringify(donorSuppress(6, 8))')).suppressed === true);

  console.log('\nA whole breakdown cannot be opened by a weak floor\n');

  const rows = [{ key: 'a', value: 100 }, { key: 'b', value: 3 }, { key: 'c', value: 80 }];
  const ctxResult = (floor) => JSON.parse(run(
    `JSON.stringify(donorPartition(${JSON.stringify(rows)}, ${JSON.stringify(floor)}))`));
  for (const weak of [1, 0, 2, '1']) {
    const p = ctxResult(weak);
    ok(`donorPartition with a floor of ${JSON.stringify(weak)} withdraws the breakdown`,
      p.totalPublishable === false && p.cells.every((c) => c.value === null),
      JSON.stringify(p.cells.map((c) => c.value)));
  }

  console.log('\nBoth surfaces agree on the minimum\n');

  const gateFloor = Number(run('DONOR_FLOOR'));
  ok('the client constant equals the server constant', gateFloor === P.SUPPRESSION_FLOOR,
    `client ${gateFloor} vs server ${P.SUPPRESSION_FLOOR}`);
  ok('the gate states its floor in one place', gateFloor === 5);

  console.log(`\n${passed} checks passed\n`);
})();
