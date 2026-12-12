/* A date on a Kenyan form means a date in Nairobi.

   Three defects in this codebase had one cause: a civil date taken by slicing a
   UTC instant. A delegation ended three hours late; a roster week belonged to
   the previous week for the first three hours of a Monday; a handover packet
   dated a leave period from yesterday for anyone opening it between midnight
   and 03:00 EAT. Each was invisible in testing because the tests ran in the
   afternoon, and each is wrong for exactly the hours when a field worker starts
   early.

   delegation-window.mjs and roster-week-boundary.mjs pin the two behavioural
   cases. This pins the shared helper they rely on, and the handover packet that
   still used the slice.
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

/* ---- the helper the whole application depends on ------------------------ */

ok(run('typeof dateOnly') === 'function', 'dateOnly() exists to express a Nairobi date');

/* Nairobi is UTC+3 with no daylight saving, so 21:00 UTC is already tomorrow
   in Nairobi and 20:59 UTC is still today. */
const cases = [
  ['2026-01-18T20:59:00.000Z', '2026-01-18', 'the last minute before the EAT rollover'],
  ['2026-01-18T21:00:00.000Z', '2026-01-19', 'the EAT rollover itself'],
  ['2026-01-18T21:30:00.000Z', '2026-01-19', 'the morning of the next day in EAT'],
  ['2026-01-19T06:00:00.000Z', '2026-01-19', 'mid-morning, when tests usually run'],
  ['2026-02-28T21:00:00.000Z', '2026-03-01', 'a month boundary'],
  ['2026-12-31T21:00:00.000Z', '2027-01-01', 'a year boundary'],
];
for (const [iso, expected, label] of cases) {
  const got = run(`dateOnly(${JSON.stringify(iso)})`);
  ok(got === expected, `dateOnly: ${label}`, `${iso} -> ${got}, expected ${expected}`);
}

/* A value that is already a civil date must pass through untouched: re-parsing
   "2026-01-19" as UTC midnight would be fine, but an offset-bearing string must
   never be treated as one. */
ok(run('dateOnly("2026-01-19")') === '2026-01-19',
  'dateOnly leaves an existing civil date alone');
ok(run('dateOnly(null)') === '' && run('dateOnly("not a date")') === '',
  'dateOnly refuses to invent a date from nothing');

/* The old expression and the helper must actually disagree in the EAT morning,
   or the change below would be cosmetic. */
const slice = '2026-01-18T21:30:00.000Z'.slice(0, 10);
const civil = run('dateOnly("2026-01-18T21:30:00.000Z")');
ok(slice !== civil, 'the UTC slice and the Nairobi date differ in the EAT morning',
  `both gave ${civil}`);

/* ---- the handover packet ----------------------------------------------- */

/* The packet dates a leave period. It is seeded relative to "today", so the
   check is that the seeded fromDate equals the Nairobi date and not the UTC one
   while the packet is being read in the EAT morning. */
/* Packets are seeded only for a synthetic dataset, so the store is built the
   same way the application builds it — with the clock frozen at 00:30 EAT.

   Freezing is the whole point. Run against the real clock this check only
   distinguishes the two implementations between midnight and 03:00 EAT, so for
   the other twenty-one hours it passes against the defect and proves nothing.
   The first version of this test did exactly that and survived an injection. */
const FROZEN = '2026-01-18T21:30:00.000Z'; /* EAT Monday 19 January, 00:30 */
const packet = run(`(function(){
    var FIXED = Date.parse(${JSON.stringify(FROZEN)});
    var RealDate = Date;
    var FrozenDate = function(){
      var args = Array.prototype.slice.call(arguments);
      if (!args.length) return new RealDate(FIXED);
      return new (Function.prototype.bind.apply(RealDate, [null].concat(args)))();
    };
    FrozenDate.now = function(){ return FIXED; };
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    FrozenDate.prototype = RealDate.prototype;
    globalThis.Date = FrozenDate;
    try {
      delete DB.db.handoverPackets;
      HANDOVER_PARTNERS.ensureStore();
      var pk = (DB.db.handoverPackets || [])[0];
      if (!pk) return { missing: true };
      return { from: pk.fromDate, to: pk.toDate,
               nairobiDate: dateOnly(new RealDate(FIXED).toISOString()),
               utcDate: new RealDate(FIXED).toISOString().slice(0, 10) };
    } finally { globalThis.Date = RealDate; }
  })()`);

ok(!packet.missing, 'a handover packet is seeded for a synthetic dataset',
  'ensureStore() produced none');
if (!packet.missing) {
  ok(/^\d{4}-\d{2}-\d{2}$/.test(packet.from),
    'the packet dates are civil dates, not timestamps', packet.from);
  ok(packet.from === packet.nairobiDate,
    'the leave period starts on the Nairobi date, not the UTC date',
    `from ${packet.from}; Nairobi ${packet.nairobiDate}; UTC ${packet.utcDate}`);
  ok(packet.utcDate !== packet.nairobiDate,
    'the check ran inside the hours where the two dates differ',
    `both ${packet.utcDate} — the clock freeze did not take effect`);
  ok(packet.to > packet.from, 'the period ends after it starts', packet.from + '..' + packet.to);
}

/* ---- the source cannot quietly go back --------------------------------- */

/* dateOnly is the reviewed way to express this. A new slice is how the three
   defects above were written, so its return is a suite failure rather than a
   discovery three months later. */
const fs = createRequire(import.meta.url)('node:fs');
const path = createRequire(import.meta.url)('node:path');
const srcDir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const offenders = [];
for (const file of fs.readdirSync(srcDir)) {
  if (!file.endsWith('.js')) continue;
  if (file === 'sync.js') continue; /* outside the build; asserted elsewhere */
  const text = fs.readFileSync(path.join(srcDir, file), 'utf8');
  /* Anchored on a date VALUE being sliced — `someDate.toISOString().slice(0,10)`
     — and not on the pattern alone. Matching the pattern anywhere flagged
     care_rules.js, which adds three hours before slicing precisely so the result
     is the Nairobi day, and care.js, where the slice is a round-trip validation.
     Both were correct code; the test was wrong. */
  const hits = text.split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /(new Date\(|\.getTime\(\)|\b\w*(?:from|to|now|today|at|date|day|start|end)\b\)?)\.toISOString\(\)\.slice\(0,\s*10\)/i.test(line))
    .filter(({ line }) => !/\+\s*3\s*\*\s*3600000|CARE_TZ|dateOnly\(/i.test(line))
    /* Internal-consistency arithmetic is not a civil-date question when every
       operand comes from the same parsed `YYYY-MM-DD`. tb_dispensing derives the
       refill window, the exhaustion date and their labels from one stored day,
       so rounding them through UTC midnight moves nothing. Its clock —
       `today` — is a separate line and is fixed; the sweep flagged the labels,
       which were correct. */
    .filter(({ line }) => !/windowStart|windowEnd|\bexhaust\b|\bgiven\b/.test(line));
  for (const h of hits) offenders.push(`${file}:${h.n} ${h.line.trim().slice(0, 90)}`);
}
ok(offenders.length === 0,
  'no source file takes a civil date by slicing a UTC instant',
  offenders.slice(0, 6).join(' | '));

console.log(`\n${checks - failed}/${checks} civil-date field checks passed`);
process.exit(failed ? 1 : 0);
