/* ============================================================================
   budget-commitments.mjs

   Money already ordered is money already promised, and the projection ignored it.

   The forecast read `SPEND.open` - the outstanding orders on a budget line -
   and put it in a column. It never entered the arithmetic. So a 780,000 KES line
   with 60,000 paid and **500,000 already committed** reported:

       projected      186,000        (paid-only rate extrapolated)
       position       594,000 under  (780,000 - 186,000)
       left per day    34,286        (594,000 / 21 remaining days)

   Every figure defensible on its own terms and the set together is an
   instruction to spend 34,286 a day of money that is already owed. This is the
   failure mode that matters most in a finance screen: not a wrong number, a
   confident one.

   What is pinned here:

     * the allowance subtracts committed money;
     * the county position includes it;
     * dropped commitments are still visible as a separate figure, so the reader
       can see which part is certain and which may still be cancelled;
     * an over-committed line does not produce a negative allowance, which would
       read as a refund;
     * the rendered panel states "after committed" rather than showing the
       confident number alone.

   Structural, not visual: this drives the real module and reads its output. No
   browser was used, so this is not a claim about how the panel looks.
   ============================================================================ */
'use strict';

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom');

let passed = 0;
const ok = (name, cond, detail) => {
  if (!cond) { console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); process.exitCode = 1; }
  else { passed += 1; console.log(`  ok  ${name}`); }
};

const { run } = makeCtx({ setTimeout: () => 0 });
run('DB.load(); DB.seedDemo();');

/* Build a single line in a known state, then read the projection for it. */
const scenario = (paid, committed, budget) => run(`
  (function(){
    const u = (DB.db.users||[]).find(x=>x.roleId==='director');
    const b = (DB.db.budgets||[])[0];
    const cid = b.countyId, p = b.period;
    DB.db.budgets = DB.db.budgets.map(x => x.line === b.line && x.countyId === cid && x.period === p
      ? Object.assign({}, x, { amount: ${budget} }) : x);
    DB.db.transactions = (DB.db.transactions||[]).filter(
      t => !(t.countyId === cid && t.budgetLine === b.line && String(t.date||'').startsWith(p)));
    /* ${'paid'} KES paid across the first ten days, in two payments. */
    DB.db.transactions.push({id:'p1',countyId:cid,budgetLine:b.line,date:p+'-03',amount:${Math.round(paid/2)},status:'paid',receipt:true});
    DB.db.transactions.push({id:'p2',countyId:cid,budgetLine:b.line,date:p+'-06',amount:${Math.round(paid/2)},status:'paid',receipt:true});
    if (${committed} > 0)
      DB.db.transactions.push({id:'c1',countyId:cid,budgetLine:b.line,date:p+'-08',amount:${committed},status:'approved',receipt:false});
    const f = BUDGET_FORECAST.build(u,{countyId:cid,period:p,asOf:p+'-10'});
    const r = f.rows.find(x => x.line === b.line) || {};
    return { ok:f.ok, line:r.line, budget:r.budget, paid:r.paid, committed:r.committed,
      projected:r.projected, projectedWithCommitted:r.projectedWithCommitted,
      allowance:r.allowancePerRemainingDay, allowanceIfDropped:r.allowanceIfCommittedDropped,
      variance:r.variance, varianceOnPaidOnly:r.varianceOnPaidOnly, overBudget:r.overBudget,
      committedOverBudget:r.committedOverBudget, remainingDays:r.remainingDays,
      county:{ committedTotal:f.committedTotal, projectedWithCommittedTotal:f.projectedWithCommittedTotal,
               projectedTotal:f.projectedTotal, budgetTotal:f.budgetTotal, overBudget:f.overBudget } };
  })()`);

console.log('\nA line with committed money no longer invites spending it again\n');

const withCommit = scenario(60000, 500000, 780000);
ok('the line is projected at all', withCommit.ok && typeof withCommit.projected === 'number');
ok('the commitment is still reported', withCommit.committed === 500000, String(withCommit.committed));

/* (780,000 - 60,000 - 500,000) / 21 = 10,476 */
const expected = Math.max(0, Math.round((780000 - 60000 - 500000) / withCommit.remainingDays));
ok('the daily allowance subtracts committed money', withCommit.allowance === expected,
  `got ${withCommit.allowance}, expected ${expected} over ${withCommit.remainingDays} days`);
ok('the allowance is materially lower than the paid-only figure',
  withCommit.allowance < withCommit.allowanceIfDropped,
  `after committed ${withCommit.allowance} vs paid-only ${withCommit.allowanceIfDropped}`);
ok('the paid-only allowance is still available, so the difference is inspectable',
  withCommit.allowanceIfDropped === Math.round((780000 - 60000) / withCommit.remainingDays),
  String(withCommit.allowanceIfDropped));

console.log('\nThe position a director reads includes money already promised\n');

ok('variance uses the committed-aware position', withCommit.variance === 186000 + 500000 - 780000,
  `got ${withCommit.variance}`);
ok('the paid-only variance is kept separately', withCommit.varianceOnPaidOnly === 186000 - 780000,
  String(withCommit.varianceOnPaidOnly));
ok('the two variances differ, so the commitment is not invisible',
  withCommit.variance !== withCommit.varianceOnPaidOnly);
ok('the county committed total is summed', withCommit.county.committedTotal >= 500000,
  String(withCommit.county.committedTotal));
ok('the county month-end total includes commitments',
  withCommit.county.projectedWithCommittedTotal === withCommit.county.projectedTotal + withCommit.county.committedTotal,
  `${withCommit.county.projectedWithCommittedTotal} vs ${withCommit.county.projectedTotal} + ${withCommit.county.committedTotal}`);

console.log('\nWhere nothing is committed, nothing changes\n');

const noCommit = scenario(60000, 0, 780000);
ok('the allowance is the paid-only allowance', noCommit.allowance === noCommit.allowanceIfDropped,
  `${noCommit.allowance} vs ${noCommit.allowanceIfDropped}`);
ok('the projection equals the committed-aware projection',
  noCommit.projected === noCommit.projectedWithCommitted,
  `${noCommit.projected} vs ${noCommit.projectedWithCommitted}`);
ok('the variance is unchanged', noCommit.variance === noCommit.varianceOnPaidOnly);
ok('no commitment note is produced', noCommit.committed === 0);

console.log('\nAn over-committed line is reported, not turned into a refund\n');

const over = scenario(100000, 900000, 780000);
ok('the line is flagged as over-committed', over.committedOverBudget === true);
ok('the allowance is zero, never negative', over.allowance === 0, String(over.allowance));
ok('the variance shows the overrun', over.variance > 0, String(over.variance));
ok('the over-budget flag is set from the committed-aware figure', over.overBudget === true);

console.log('\nThe rendered panel does not show the confident number alone\n');

const html = run(`
  (function(){
    const u = (DB.db.users||[]).find(x=>x.roleId==='director');
    const b = (DB.db.budgets||[])[0];
    const cid=b.countyId, p=b.period;
    /* Clear EVERY transaction in this county and period, not only the ones this
       scenario writes: a previous scenario in the same run left an over-committed
       line behind, and the panel was rendering that instead of this one. */
    DB.db.transactions = (DB.db.transactions||[]).filter(
      t => !(t.countyId === cid && String(t.date||'').startsWith(p)));
    DB.db.transactions.push({id:'p1',countyId:cid,budgetLine:b.line,date:p+'-03',amount:30000,status:'paid',receipt:true});
    DB.db.transactions.push({id:'c1',countyId:cid,budgetLine:b.line,date:p+'-08',amount:400000,status:'approved',receipt:false});
    return BUDGET_FORECAST.panel(u,{countyId:cid,period:p,asOf:p+'-10'});
  })()`);

ok('the panel renders', typeof html === 'string' && html.length > 200);
ok('the panel has a committed column', /Committed/.test(html), 'no Committed column in the rendered panel');
ok('the panel labels the allowance as being after commitments',
  /after committed/.test(html), 'the allowance is shown without saying what it accounts for');
ok('the panel says the position includes committed money',
  /includes committed/.test(html), 'the month-end KPI does not say commitments are counted');
ok('the panel still states that a projection is not a commitment',
  /not a commitment/i.test(html), 'the caveat was lost');

console.log(`\n${passed} budget commitment checks passed\n`);
