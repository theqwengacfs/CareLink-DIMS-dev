/* The public portal is the one screen anybody can open without signing in.

   It says, in its own banner, that "zero patient names, National IDs, CCC
   numbers or individual disease profiles are ever exposed on this portal". That
   is a strong claim about a page built from the same database the clinical
   registers read, so it is worth measuring rather than repeating.

   Measuring it correctly took three attempts, and the failures are the point:

     1. Searching for a patient's code found none — but the second check, for
        patient NAMES, "found" fourteen. Reading them showed fifteen staff cards
        ("Daniel Naphtaly Ombija · Head of Media"), whose names contain common
        Kenyan name pairs that also happen to be patients' entire names.
     2. Word-boundary matching still matched, because a space is a boundary: the
        patient "Naphtaly Ombija" sits inside "Daniel Naphtaly Ombija".
     3. Only removing the published team listing and re-testing settled it.

   So this suite does what (3) does: it strips the team cards, then asserts that
   no patient name and no patient code survives anywhere in what is left. The
   staff listing itself is a deliberate publication of staff, not patients, and
   the suite says so rather than treating it as a leak.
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

/* The portal must render with nobody signed in. If it needs a session it is not
   a public page, and the rest of this suite would be measuring the wrong thing. */
const portal = run(`(function(){
    AUTH.user = null; AUTH.session = null;
    try { return String(renderPublicPortal({})); }
    catch (e) { return 'ERR ' + e.message; }
  })()`);

ok(typeof portal === 'string' && portal.indexOf('ERR ') !== 0,
  'the portal renders with nobody signed in', String(portal).slice(0, 80));
ok(portal.length > 1000, 'and it renders a real page', `${portal.length} characters`);

/* ---- no patient identifier survives the published team listing ---------- */

const leak = run(`(function(){
    var h = String(renderPublicPortal({}));
    /* The team cards publish staff names by design. Remove them, with a small
       margin of the markup around them, so what remains is the programme
       narrative rather than the staff directory. */
    var stripped = h.replace(/<div class="ptm">[\\s\\S]*?<\\/div><\\/div>/g, '');
    var names = [], codes = [];
    (DB.db.patients || []).forEach(function(p){
      if (p.name && stripped.indexOf(p.name) !== -1) names.push(p.name);
      if (p.code && stripped.indexOf(p.code) !== -1) codes.push(p.code);
    });
    return {
      cards: (h.match(/<div class="ptm">/g) || []).length,
      names: names.length, nameSample: names.slice(0, 5),
      codes: codes.length, codeSample: codes.slice(0, 5),
      gps: /-?\\d+\\.\\d{3,},\\s*-?\\d+\\.\\d{3,}/.test(stripped),
      phone: /\\b0[17]\\d{8}\\b/.test(stripped)
    };
  })()`);

ok(leak.cards > 0, 'the published team listing was found and excluded',
  `${leak.cards} team cards — otherwise this measures the wrong page`);
ok(leak.names === 0, 'no patient name appears on the public portal',
  `${leak.names}: ${(leak.nameSample || []).join(', ')}`);
ok(leak.codes === 0, 'no patient code appears on the public portal',
  `${leak.codes}: ${(leak.codeSample || []).join(', ')}`);
ok(leak.gps === false, 'and no household GPS coordinate appears');
ok(leak.phone === false, 'and no Kenyan mobile number appears');

/* ---- the banner's claim matches the measurement ------------------------- */

/* The page tells the reader what it guarantees. Pinning the sentence to the
   measurement means the promise cannot drift away from the behaviour without a
   suite failure — which is how a published guarantee should be held. */
ok(/Zero patient names, National IDs, CCC numbers or individual disease profiles/.test(portal),
  'the portal states what it withholds, so the claim is testable');
ok(/role-based access/.test(portal) && /consent/.test(portal),
  'and says where records actually live and on what condition photography is published');

/* ---- the portal is not a route into the registers ----------------------- */

/* A public screen must not offer a way into clinical detail. Every control it
   renders is checked against the action registry: a portal button that resolves
   to a clinical action would be a doorway nobody reviewed. */
const clinicalActions = run(`(function(){
    var h = String(renderPublicPortal({}));
    var re = /data-act="([^"]+)"/g, m, names = [];
    while ((m = re.exec(h))) names.push(m[1]);
    var clinical = names.filter(function(n){
      return /patient|clinical|dispens|referral|hosp|medical/.test(n);
    });
    return { total: names.length, clinical: clinical };
  })()`);

ok(clinicalActions.total > 0, 'the portal renders controls to measure',
  `${clinicalActions.total}`);
ok(clinicalActions.clinical.length === 0,
  'no control on the public portal reaches a clinical action',
  (clinicalActions.clinical || []).join(', '));

console.log(`\n${checks - failed}/${checks} public portal checks passed`);
process.exit(failed ? 1 : 0);
