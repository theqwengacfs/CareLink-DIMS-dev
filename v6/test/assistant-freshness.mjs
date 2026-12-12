/* Answers have to say how old the records behind them are.

   The assistant already stamped every reply with `at`, and `at` is todayISO() —
   the moment the question was asked. It says nothing about the data. A caseload
   figure computed from a snapshot saved thirty days ago, or from a browser that
   had lost the host entirely, came back byte-for-byte identical to one computed
   from the live database: same shape, same wording, same confidence. These are
   numbers a person acts on, and there was no way to know whether "3,379 active"
   described today or last month.

   The measures below drive the sync layer through the states it can actually
   report and check what each one tells the reader. They are written against the
   answer text, not an internal flag, because the text is what a person reads.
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

const signIn = () => run(`AUTH.user = (DB.db.users||[]).filter(function(x){
  return x && x.roleId === 'mcm'; })[0] || (DB.db.users||[]).filter(function(x){
  return x && RBAC.has(x, 'patient.list'); })[0]`);
signIn();

/* Answer a fixed question under a given sync state and save date. */
const answerWith = (state, savedIso) => run(`(function(){
  try { SYNC.state = ${JSON.stringify(state)}; SYNC.saved = ${savedIso === null ? 'null' : JSON.stringify(savedIso)}; } catch(_e) {}
  if (${savedIso === null ? 'true' : 'false'}) {
    if (!DB.db.meta) DB.db.meta = {};
    delete DB.db.meta.serverSaved;
  } else if (DB.db.meta) {
    DB.db.meta.serverSaved = ${savedIso === null ? 'null' : JSON.stringify(savedIso)};
  }
  var a = AI.answer(AUTH.user, 'how many patients do we have');
  return { text:String(a.text || ''), fresh:a.dataFresh || null, at:a.at };
})()`);

const daysAgo = (n) => {
  const d = new Date(run('dateOnly(todayISO())') + 'T00:00:00Z');
  return new Date(d.getTime() - n * 86400000).toISOString().slice(0, 10) + 'T09:00:00.000Z';
};

/* ---- every answer states the age of its records ------------------------ */

const live = answerWith('connected', daysAgo(0));
ok(/Records read:/.test(live.text), 'an answer states where its records were read from',
  live.text.slice(-90));
ok(live.fresh && live.fresh.central === true,
  'a connected answer is marked central', JSON.stringify(live.fresh));
ok(live.fresh && live.fresh.days === 0, 'and its age is zero days',
  JSON.stringify(live.fresh && live.fresh.days));
ok(/saved today/.test(live.text), 'which it says plainly', live.text.slice(-70));

/* The question's own timestamp must not be mistaken for the data's. */
const stale = answerWith('connected', daysAgo(30));
ok(/30 days ago/.test(stale.text),
  'a snapshot saved thirty days ago is reported as thirty days old',
  stale.text.slice(-140));
ok(/Anything recorded since then is not in this answer/.test(stale.text),
  'and the reader is told what the age costs them', stale.text.slice(-140));
ok(stale.fresh && stale.fresh.days === 30, 'the measured age is thirty days',
  JSON.stringify(stale.fresh && stale.fresh.days));
/* `at` is the question's instant, so it advances with every call; what matters
   is that it is the same *day* for a live and a month-old answer, which is
   exactly why it could not distinguish them. */
ok(String(stale.at).slice(0, 10) === String(live.at).slice(0, 10),
  'both answers carry the same question date, which is why the question timestamp was not enough',
  `${stale.at} / ${live.at}`);

/* One day reads as one day, not "1 days". */
const yesterday = answerWith('connected', daysAgo(1));
ok(/1 day ago/.test(yesterday.text) && !/1 days ago/.test(yesterday.text),
  'a single day reads as "1 day ago"', yesterday.text.slice(-120));

/* ---- a browser that never reached the host is not central -------------- */

/* 'device' is the state where no central server answered. This is the most
   dangerous case to leave unlabelled: the numbers are real, local and possibly
   weeks behind everyone else, and they still render. */
const device = answerWith('device', null);
ok(device.fresh && device.fresh.central === false,
  'a device-only answer is not marked central', JSON.stringify(device.fresh));
ok(/on this device only/i.test(device.text),
  'and says the records are on this device only', device.text.slice(-150));
ok(/may be missing updates made elsewhere/.test(device.text),
  'including what that costs the reader', device.text.slice(-150));

/* A connection that is down but has a save date still states the save date;
   it must not silently drop the age because the state changed. */
const offlineWithDate = answerWith('error', daysAgo(12));
ok(/12 days ago/.test(offlineWithDate.text),
  'a disconnected session still reports how old its last save is',
  offlineWithDate.text.slice(-130));

/* ---- a wrong clock is said to be a wrong clock ------------------------ */

const future = answerWith('connected', daysAgo(-3));
ok(/clock disagrees/.test(future.text),
  'a save date in the future is called a clock disagreement, not a negative age',
  future.text.slice(-140));
ok(!/-\d+ days/.test(future.text), 'and no negative age is printed',
  future.text.slice(-140));

/* ---- the statement is carried in the answer object -------------------- */

/* Anything that renders or logs an answer should be able to read the age
   without parsing the sentence. */
ok(live.fresh && typeof live.fresh.statement === 'string' && live.fresh.statement.length > 20,
  'the age is available as a structured field, not only as prose');
ok(stale.fresh && stale.fresh.saved === daysAgo(30).slice(0, 10),
  'and names the exact save date it measured from',
  JSON.stringify(stale.fresh && stale.fresh.saved));

/* ---- and the figure itself is still correct --------------------------- */

/* Freshness must not have been bought by making the count vague or absent. */
ok(/caseload is \*\*\d+ active\*\*/.test(stale.text),
  'a stale answer still states the figure, now with its age attached',
  stale.text.slice(0, 90));

/* Sign-out and re-sign-in must not leave a stale claim behind: the next answer
   has to be measured again rather than reuse the previous statement. */
const freshAgain = answerWith('connected', daysAgo(0));
ok(/saved today/.test(freshAgain.text),
  'the statement is measured per answer, not cached from an earlier one',
  freshAgain.text.slice(-90));

console.log(`\n${checks - failed}/${checks} assistant freshness checks passed`);
process.exit(failed ? 1 : 0);
