/* The field roster is a week, and a week starts on the Monday the person reads
   on their own clock.

   It was resolved from a UTC instant. Somebody opening the planner at 00:30 on
   a Monday in Kisumu was given the PREVIOUS week — 12 to 16 January instead of
   19 to 23 — because UTC still said Sunday evening. The proposal was then filed
   under the wrong week start, so the work sat in last week's plan.

   This is the same defect class as the delegation window. Both are civil dates
   resolved from a UTC instant, and both fail for three hours a day, which is
   exactly long enough to be invisible in testing and long enough to matter to a
   person who starts early.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom.js');

const { run } = makeCtx();
run('DB.load(false)');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* A field worker is the person the roster belongs to. */
run(`globalThis.__u = DB.db.users.filter(function(x){ return x.roleId === 'chw'; })[0]`);
ok(!!run('__u'), 'a field worker has an account to plan for', 'no chw account in the seed');
run('AUTH.user = __u');

const WEEK = ['2026-01-19', '2026-01-20', '2026-01-21', '2026-01-22', '2026-01-23'];

/* Nairobi is UTC+3, so each Nairobi midnight is 21:00 UTC the day before. */
const cases = [
  ['EAT Monday 00:30 — the three hours the UTC date belonged to last week',
    '2026-01-18T21:30:00.000Z'],
  ['EAT Monday 09:00 — a normal working morning',
    '2026-01-19T06:00:00.000Z'],
  ['EAT Friday 23:30 — the end of the working week',
    '2026-01-23T20:30:00.000Z'],
  ['EAT Saturday 00:30 — the same three hours at the other edge',
    '2026-01-23T21:30:00.000Z'],
];

for (const [label, instant] of cases) {
  const plan = run(`(function(){
      var r = SCHED.propose(__u, { weekStart: ${JSON.stringify(instant)} });
      return r && r.ok ? { weekStart: r.plan.weekStart,
        days: r.plan.days.map(function(d){ return d.date; }) } : { error: r && r.msg };
    })()`);
  ok(plan && !plan.error, `${label}: a proposal is produced`, plan && plan.error);
  if (!plan || plan.error) continue;
  ok(plan.weekStart === '2026-01-19',
    `${label}: the week is filed under Monday 19 January`, `got ${plan.weekStart}`);
  ok(JSON.stringify(plan.days) === JSON.stringify(WEEK),
    `${label}: the five working days are 19-23 January`, plan.days.join(','));
}

/* ---- the week start is the Monday the stops sit on ---------------------- */

/* Not merely a plausible date: a plan whose weekStart is not the Monday of its
   own days would archive under one week and display in another. */
const consistent = run(`(function(){
    var bad = [];
    var probes = ['2026-01-18T21:30:00.000Z','2026-01-19T06:00:00.000Z',
                  '2026-01-23T20:30:00.000Z','2026-01-23T21:30:00.000Z'];
    for (var i = 0; i < probes.length; i++) {
      var r = SCHED.propose(__u, { weekStart: probes[i] });
      if (!r || !r.ok) continue;
      if (r.plan.days.length && r.plan.weekStart !== r.plan.days[0].date)
        bad.push(probes[i] + ' -> ' + r.plan.weekStart + ' vs ' + r.plan.days[0].date);
    }
    return bad;
  })()`);
ok(Array.isArray(consistent) && consistent.length === 0,
  'every proposal is filed under the Monday its own days begin on',
  (consistent || []).join('; '));

/* ---- the five days are consecutive and weekdays ------------------------ */

const shape = run(`(function(){
    var r = SCHED.propose(__u, { weekStart: '2026-01-18T21:30:00.000Z' });
    if (!r || !r.ok) return { error: 'no proposal' };
    return { n: r.plan.days.length, days: r.plan.days.map(function(d){ return d.date; }),
             weekdays: r.plan.days.map(function(d){ return d.weekday; }) };
  })()`);
ok(shape && shape.n === 5, 'a week has five working days', shape && String(shape.n));
if (shape && shape.days) {
  const gaps = shape.days.slice(1).map((d, i) => {
    const a = Date.parse(shape.days[i] + 'T00:00:00Z');
    const b = Date.parse(d + 'T00:00:00Z');
    return Math.round((b - a) / 86400000);
  });
  ok(gaps.every((g) => g === 1), 'the five days are consecutive', gaps.join(','));
  ok(JSON.stringify(shape.weekdays) === JSON.stringify([1, 2, 3, 4, 5]),
    'and numbered Monday to Friday', shape.weekdays.join(','));
}

console.log(`\n${checks - failed}/${checks} roster week-boundary checks passed`);
process.exit(failed ? 1 : 0);
