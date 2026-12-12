/* A safeguard that is switched on and does nothing.

   Settings -> role preferences offered eighteen switches, each rendered as
   "Enabled" beside a specific promise:

     Mandatory Signed Consent Verification Gate
       "Block publication if beneficiary consent has expired or lacks guardian
        co-signature for minors."          (media head, PR)

     Strict Receipt & Voucher Reference Check
       "Highlight disbursements and hospital reconciliations awaiting supporting
        voucher numbers."                  (finance, procurement)

     Auto-Compile Full Discharge Summary on Approval
       "Generate the printable ... Discharge Summary and Referral Handover sheet
        upon discharge."                   (nurse, MCM, dept head)

   Not one of the eighteen keys is read anywhere outside the file that draws the
   switch. The button stores a value in personalPrefs that no other code looks
   at, so a media officer was shown a consent gate switched on and could publish
   without one, and a clinical lead was shown a discharge pack switched on and
   would get none.

   Wiring eighteen behaviours is eighteen design decisions, several of which
   would change clinical or financial behaviour that is deliberately paused.
   Telling someone a safeguard is active when it is not is not a design
   decision. The switches now say they are not applied, the card says it once
   across the top, and the stored preference is kept so wiring a key later
   honours the choices people already made.

   The check below is the one that matters and it is deliberately able to fail:
   it walks every role's card, and if any switch is ever rendered as an active
   control without being wired, the suite says so.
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

const plain = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/* ---- every role's card, as it is actually rendered ---------------------- */

const cards = run(`(function(){
  var seen = {}, out = [];
  (DB.db.users||[]).filter(function(u){ return u && u.status === 'active' && !u.unconfirmed; })
    .forEach(function(u){
      if (seen[u.roleId]) return;
      seen[u.roleId] = 1;
      var html = '';
      try { html = String(ROLE_CTX.roleSpecificSettingsHTML(u)); } catch (e) { html = ''; }
      var keys = (html.match(/data-key="([^"]+)"/g) || []).map(function(s){ return s.slice(10, -1); });
      out.push({ roleId:u.roleId, username:u.username, html:html, keys:keys });
    });
  return out;
})()`);

ok(cards.length >= 10, 'the settings screens of every role were rendered', String(cards.length));

const withToggles = cards.filter((c) => c.keys.length > 0);
ok(withToggles.length >= 6, 'several roles are offered switches', String(withToggles.length));

/* ---- no switch may be presented as an active safeguard ---------------- */

/* The stored-preference reader. A key is "wired" only if some file other than
   the settings screen consults it; the suite cannot see that from inside the
   page, so it takes the module's own declaration and holds the two together. */
const declared = run(`JSON.stringify(typeof ROLE_PREF_WIRED === 'undefined' ? null : ROLE_PREF_WIRED)`);

const active = [];
const flagged = [];
for (const card of withToggles) {
  const text = plain(card.html);
  for (const key of card.keys) {
    /* the row around this key, from its title to the next key or the end */
    const idx = card.html.indexOf(`data-key="${key}"`);
    /* This row only: from its own opening tag to the key it carries. Reading on
       to the next key would swallow the following row's badge and report a wired
       control as flagged, which is exactly what the first version of this check
       did. */
    const rowStart = card.html.lastIndexOf('<div class="spread"', idx);
    const row = card.html.slice(rowStart < 0 ? 0 : rowStart, idx);
    const rowText = plain(row);
    if (/not yet applied/.test(rowText)) flagged.push(`${card.roleId}:${key}`);
    else active.push(`${card.roleId}:${key}`);
  }
  ok(/These preferences are not yet applied/.test(text),
    `${card.roleId}: the card carries the banner, not only the rows`,
    text.slice(0, 100));
}

/* The rule, stated once: a switch is rendered as an active control if and only
   if it is declared wired. Two are (focusDigest, critBannerFirst); the rest are
   flagged. If someone adds a key to ROLE_PREF_WIRED without changing the code
   that draws the promised thing, this fails, and if they render a control
   without declaring it, this fails too. */
const declaredWired = (() => {
  try { return JSON.parse(run('JSON.stringify(typeof ROLE_PREF_WIRED === "undefined" ? {} : ROLE_PREF_WIRED)')); }
  catch (_e) { return {}; }
})();
const wiredKeys = Object.keys(declaredWired).filter((k) => declaredWired[k]);
ok(wiredKeys.length > 0, 'at least one switch is genuinely connected', JSON.stringify(wiredKeys));

const activeButNotDeclared = active.filter((a) => !wiredKeys.includes(a.split(':')[1]));
ok(activeButNotDeclared.length === 0,
  'no switch is rendered as an active control unless it is declared connected',
  activeButNotDeclared.join(', '));

const declaredButFlagged = wiredKeys.filter((k) => flagged.some((f) => f.endsWith(':' + k)));
ok(declaredButFlagged.length === 0,
  'a switch declared connected is not still marked as not applied',
  declaredButFlagged.join(', '));

/* The declared ones must outnumber nothing and must still be a minority: the
   point of the batch was that most of this screen does nothing yet. */
ok(flagged.length > 0,
  'some switches remain marked as not applied', String(flagged.length));

/* ---- and the row says what that means --------------------------------- */

for (const card of withToggles.slice(0, 6)) {
  const text = plain(card.html);
  ok(/does not yet change what the system does/.test(text),
    `${card.roleId}: the rows say what "not yet applied" costs`,
    text.slice(0, 120));
}

/* The banner must not claim the rules themselves are optional: the ones that do
   run are enforced regardless of these switches, and saying otherwise would be
   the same fault in the other direction. */
ok(withToggles.every((c) => /enforced regardless of these switches/.test(plain(c.html))),
  'the banner says the rules that do run are enforced regardless of these switches');

/* ---- the specific promises that were being made ---------------------- */

const promises = [
  ['Block publication if beneficiary consent has expired', 'the consent gate'],
  ['awaiting supporting voucher numbers', 'the receipt check'],
  ['Auto-Compile Full Discharge Summary', 'the discharge pack'],
];
const allText = withToggles.map((c) => plain(c.html)).join(' ');
for (const [phrase, what] of promises) {
  ok(allText.includes(phrase), `${what} is still described on the screen`, phrase);
}
/* Each of those descriptions must now sit under a "not yet applied" mark. */
for (const [phrase, what] of promises) {
  const near = withToggles.find((c) => plain(c.html).includes(phrase));
  ok(near && /not yet applied/.test(plain(near.html)),
    `${what} is marked as not applied, because nothing enforces it`, what);
}

/* ---- a declared switch must actually do something --------------------- */

/* This is the half that matters. Declaring a key connected is a claim that the
   code which draws the promised thing reads the stored value. These drive the
   real render paths through both positions of each switch, so a declaration
   cannot be made true by editing the declaration alone. */

const focus = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.username === 'kisumu.admin'; })[0];
  AUTH.user = u;
  DB.db.personalPrefs = DB.db.personalPrefs || {};
  delete DB.db.personalPrefs[u.id];
  var dflt = ROLE_CTX.heroQuickTabs(u).length;
  DB.db.personalPrefs[u.id] = { focusDigest:false };
  var off = ROLE_CTX.heroQuickTabs(u).length;
  DB.db.personalPrefs[u.id] = { focusDigest:true };
  var on = ROLE_CTX.heroQuickTabs(u).length;
  delete DB.db.personalPrefs[u.id];
  return { dflt:dflt, off:off, on:on };
})()`);
ok(focus.dflt > 0, 'the greeting strip is shown by default', JSON.stringify(focus));
ok(focus.off === 0, 'switching focusDigest off removes the greeting strip', JSON.stringify(focus));
ok(focus.on === focus.dflt, 'and switching it back on restores it', JSON.stringify(focus));

const crit = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.username === 'mcm.kisumu'; })[0];
  AUTH.user = u;
  DB.db.personalPrefs = DB.db.personalPrefs || {};
  delete DB.db.personalPrefs[u.id];
  var a = String(renderAttention(u));
  DB.db.personalPrefs[u.id] = { critBannerFirst:false };
  var b = String(renderAttention(u));
  delete DB.db.personalPrefs[u.id];
  var pos = function(h){ return [h.indexOf('Clinical priority'), h.indexOf('Administrative follow-up')]; };
  var pa = pos(a), pb = pos(b);
  return { defaultClinicalFirst: pa[0] > -1 && pa[1] > -1 && pa[0] < pa[1],
           offMovesClinicalBelow: pb[0] > -1 && pb[1] > -1 && pb[0] > pb[1],
           offSaysWhy: /Not pinned to the top/.test(b),
           defaultSaysNothing: !/Not pinned to the top/.test(a) };
})()`);
ok(crit.defaultClinicalFirst, 'clinical priority is drawn first by default', JSON.stringify(crit));
ok(crit.offMovesClinicalBelow,
  'switching critBannerFirst off moves it below the administrative block', JSON.stringify(crit));
ok(crit.offSaysWhy,
  'and the page says the position is a preference, not a judgement about urgency', JSON.stringify(crit));
ok(crit.defaultSaysNothing,
  'while the default position carries no disclaimer', JSON.stringify(crit));

/* A switch the behaviour checks above have just proven is read by real code
   must not be flagged as unapplied. Without this, deleting a declaration while
   the code still honours the preference leaves the screen lying in the other
   direction - and it did: removing critBannerFirst from ROLE_PREF_WIRED passed
   every check until this one was added. */
const provenWired = ['focusDigest', 'critBannerFirst'];
const provenButFlagged = provenWired.filter((k) => flagged.some((f) => f.endsWith(':' + k)));
ok(provenButFlagged.length === 0,
  'a switch the code demonstrably honours is not flagged as unapplied',
  provenButFlagged.join(', '));
for (const key of provenWired) {
  ok(wiredKeys.includes(key),
    `${key} is declared connected, because the code reads it`, JSON.stringify(wiredKeys));
}

/* ---- the preference is still stored, not deleted ---------------------- */

/* Someone who already set these keeps their choice, so wiring a key later does
   not silently reset it. */
const stored = run(`(function(){
  var u = (DB.db.users||[]).filter(function(x){ return x && x.username === 'caregiver.nyalenda'; })[0];
  AUTH.user = u;
  DB.db.personalPrefs = DB.db.personalPrefs || {};
  DB.db.personalPrefs[u.id] = { sunlightReadability: true };
  var html = String(ROLE_CTX.roleSpecificSettingsHTML(u));
  var idx = html.indexOf('data-key="sunlightReadability"');
  var before = html.lastIndexOf('Enabled', idx);
  return { shown: before > 0 && html.slice(before, before + 7) === 'Enabled',
           kept: !!(DB.db.personalPrefs[u.id] && DB.db.personalPrefs[u.id].sunlightReadability) };
})()`);
ok(stored.kept, 'an existing preference is preserved rather than reset');
ok(stored.shown, 'and is still shown to the person who set it, now marked as not applied');

/* ---- the declaration is explicit ------------------------------------- */

/* If a key is later wired, it must be declared, and then the row becomes a
   normal control. The suite must not silently keep flagging it. */
ok(declared === 'null' || /^{\s*"?/.test(declared),
  'the module either declares no wired keys or names them explicitly', String(declared));

if (declared && declared !== 'null') {
  const wired = JSON.parse(declared);
  const wiredKeys = Object.keys(wired).filter((k) => wired[k]);
  const stillFlagged = flagged.filter((f) => wiredKeys.includes(f.split(':')[1]));
  ok(stillFlagged.length === 0,
    'a key declared as wired is not marked as unapplied',
    stillFlagged.join(', '));
}

console.log(`\n${checks - failed}/${checks} role preference honesty checks passed`);
process.exit(failed ? 1 : 0);
