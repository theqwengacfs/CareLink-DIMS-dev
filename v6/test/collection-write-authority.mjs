/* Three collections the client treats as governed, and the generic write path
   did not.

   Found by listing every collection the shipped modules write and checking each
   against the server, instead of reading one module at a time. That sweep is
   what found the care notes in 6.11.64, and it is kept here as a test so the
   list cannot drift again silently.

   Measured before this, as an ordinary caregiver:
     - a work plan created with somebody else's userId
     - the head of the clinical review queue released with no reason
     - a ministry team row replaced
   All three were accepted.
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import { clinicalFixture } from './clinical-api-fixture.mjs';

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const f = await clinicalFixture();
const users = () => f.state().db.users;
const idOf = (u) => users().find((x) => x.username === u)?.id;
const put = async (tok, patch) => {
  const st = f.state();
  const r = await f.call('state', { method: 'PUT', token: tok, body: { patches: [patch], baseRev: st.rev } });
  return (r.body.rejected || []).map((x) => x.reason);
};

/* ---- a work plan belongs to one person -------------------------------- */

const otherId = idOf('mcm.kisumu');
const forged = await put(f.tokens['caregiver.nairobird'], {
  c: 'workPlans', id: 'wp-probe-1',
  set: { id: 'wp-probe-1', userId: otherId, period: '2027-01', status: 'submitted',
    objectives: 'Synthetic: written on somebody else behalf' } });
ok('a work plan cannot be created under another person\u2019s name',
  forged.includes('work_plan_owner_denied'), JSON.stringify(forged));
ok('and nothing was stored', !(f.state().db.workPlans || []).some((w) => w.id === 'wp-probe-1'));

const own = await put(f.tokens['caregiver.nairobird'], {
  c: 'workPlans', id: 'wp-probe-2',
  set: { id: 'wp-probe-2', userId: idOf('caregiver.nairobird'), period: '2027-01', status: 'submitted',
    objectives: 'Synthetic: my own plan', focus: 'Outreach', supervisorId: otherId } });
ok('a person may write their own plan', own.length === 0, JSON.stringify(own));

const overwrite = await put(f.tokens['mcm.kisumu'], {
  c: 'workPlans', id: 'wp-probe-2', set: { objectives: 'Synthetic: rewritten by a supervisor' } });
ok('somebody else cannot rewrite it, even a supervisor',
  overwrite.includes('work_plan_owner_denied'), JSON.stringify(overwrite));
ok('and the plan still says what its owner wrote',
  /my own plan/.test((f.state().db.workPlans || []).find((w) => w.id === 'wp-probe-2')?.objectives || ''));

const removed = await put(f.tokens['caregiver.nairobird'], { c: 'workPlans', id: 'wp-probe-2', del: true });
ok('and it cannot be deleted', removed.includes('work_plan_retained'), JSON.stringify(removed));

/* ---- releasing the review queue needs review authority and a reason ---- */

const noReason = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-1',
  set: { id: 'rqr-probe-1', reviewId: 'rv-1', reason: 'skip' } });
ok('a release with no real reason is refused',
  noReason.includes('review_release_reason_required'), JSON.stringify(noReason));

const caregiverRelease = await put(f.tokens['caregiver.nairobird'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-2',
  set: { id: 'rqr-probe-2', reviewId: 'rv-1', reason: 'Synthetic: releasing this one to move on' } });
ok('a caregiver cannot release the head of the queue',
  caregiverRelease.includes('review_release_authority_required'), JSON.stringify(caregiverRelease));

const forgedActor = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-3a',
  set: { id: 'rqr-probe-3a', reviewId: 'rv-1', reason: 'Synthetic: this report needs the MCM today', releasedBy: 'somebody-else' } });
ok('a release cannot name somebody else as the releaser',
  forgedActor.includes('review_release_actor_forged'), JSON.stringify(forgedActor));

const good = await put(f.tokens['mcm.kisumu'], {
  c: 'reviewQueueReleases', id: 'rqr-probe-3',
  set: { id: 'rqr-probe-3', reviewId: 'rv-1', reason: 'Synthetic: this report needs the MCM today' } });
ok('a clinical reviewer may release one', good.length === 0, JSON.stringify(good));
const stored = (f.state().db.reviewQueueReleases || []).find((r) => r.id === 'rqr-probe-3') || {};
ok('and the releaser is the session\u2019s, not the payload\u2019s',
  stored.releasedBy === idOf('mcm.kisumu'), String(stored.releasedBy));

/* ---- ministry teams are reference data --------------------------------- */

const teamWrite = await put(f.tokens['mcm.kisumu'], {
  c: 'ministryTeams', id: 'mt-probe-1',
  set: { id: 'mt-probe-1', areaId: 'nairobird', name: 'Synthetic: invented leadership' } });
ok('a ministry team row cannot be invented',
  teamWrite.includes('ministry_team_reference_denied'), JSON.stringify(teamWrite));
ok('and none was stored', !(f.state().db.ministryTeams || []).some((t) => t.id === 'mt-probe-1'));

/* ---- a care note is written once, in the author's own voice -------------- */

const forgedNote = await put(f.tokens['caregiver.nairobird'], {
  c: 'careNotes', id: 'cn-probe-1',
  set: { id: 'cn-probe-1', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
    body: 'Synthetic: the child is eating better this week', by: 'somebody-else', byName: 'Somebody Else' } });
ok('a care note is accepted from a role that may write one', forgedNote.length === 0, JSON.stringify(forgedNote));
const note = (f.state().db.careNotes || []).find((n) => n.id === 'cn-probe-1') || {};
ok('but the author is the session\u2019s, not the payload\u2019s',
  note.by && note.by !== 'somebody-else', String(note.by));
ok('and the author name comes from the directory',
  note.byName && note.byName !== 'Somebody Else' && note.byName !== 'undefined', String(note.byName));

const rewriteNote = await put(f.tokens['caregiver.nairobird'], {
  c: 'careNotes', id: 'cn-probe-1', set: { body: 'Synthetic: changed my mind about what I saw' } });
ok('a care note cannot be rewritten afterwards',
  rewriteNote.includes('care_note_immutable'), JSON.stringify(rewriteNote));

const shortNote = await put(f.tokens['caregiver.nairobird'], {
  c: 'careNotes', id: 'cn-probe-2',
  set: { id: 'cn-probe-2', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird', body: 'ok' } });
ok('a note of two words is refused', shortNote.includes('care_note_body_required'), JSON.stringify(shortNote));

const outside = await put(f.tokens['caregiver.nairobird'], {
  c: 'careNotes', id: 'cn-probe-3',
  set: { id: 'cn-probe-3', patientId: 'homa', countyId: 'homabay', areaId: 'homabay', body: 'Synthetic: note on a patient outside my county' } });
ok('a note cannot be written about a patient outside the caller\u2019s county',
  outside.length > 0 && !(f.state().db.careNotes || []).some((n) => n.id === 'cn-probe-3'), JSON.stringify(outside));

/* ---- a PDCA discussion message is a review comment ---------------------- */

/* `pdcas` is owned by the clinical command route, so it cannot be created
   through the generic path - which is correct, and is why the fixture seeds it
   into the store directly. A discussion thread hangs off a PDCA that exists. */
const pdcaRow = { id: 'pd-probe-1', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  status: 'open', reviewedAt: new Date().toISOString(), reviewedBy: idOf('mcm.kisumu'),
  reviewedByName: 'Synthetic MCM' };
f.change((st) => { st.db.pdcas = [...(st.db.pdcas || []), pdcaRow]; });

const cgDiscussion = await put(f.tokens['caregiver.nairobird'], {
  c: 'pdcaDiscussions', id: 'pdm-probe-1',
  set: { id: 'pdm-probe-1', pdcaId: pdcaRow.id, patientId: 'long', text: 'Synthetic: I disagree with this', senderId: idOf('mcm.kisumu') } });
ok('a caregiver cannot open a review thread',
  cgDiscussion.includes('pdca_discussion_authority_required') || cgDiscussion.includes('clinical_command_required'),
  JSON.stringify(cgDiscussion));

const mcmThread = await put(f.tokens['mcm.kisumu'], {
  c: 'pdcaDiscussions', id: 'pdm-probe-2',
  set: { id: 'pdm-probe-2', pdcaId: pdcaRow.id, patientId: 'long',
    text: 'Synthetic: reviewed and corrected against the paper assessment', senderId: 'somebody-else' } });
ok('a clinical reviewer may open one', mcmThread.length === 0, JSON.stringify(mcmThread));
const thread = (f.state().db.pdcaDiscussions || []).find((x) => x.id === 'pdm-probe-2') || {};
ok('and the sender is the session\u2019s, not the payload\u2019s',
  thread.senderId === idOf('mcm.kisumu'), String(thread.senderId));
ok('and it is stamped with the server\u2019s time', !!thread.at);

/* A thread on an unreviewed PDCA is a disagreement with nobody: the record has
   not been looked at yet, so there is no correction to make. */
const unreviewed = { id: 'pd-probe-2', patientId: 'long', countyId: 'kisumu', areaId: 'nairobird',
  status: 'open', reviewedAt: null };
f.change((st) => { st.db.pdcas = [...(st.db.pdcas || []), unreviewed]; });
const early = await put(f.tokens['mcm.kisumu'], {
  c: 'pdcaDiscussions', id: 'pdm-probe-3',
  set: { id: 'pdm-probe-3', pdcaId: unreviewed.id, patientId: 'long',
    text: 'Synthetic: commenting before anybody reviewed this' } });
ok('a thread cannot be opened on a PDCA nobody has reviewed',
  early.includes('pdca_discussion_not_reviewed'), JSON.stringify(early));

const rewriteThread = await put(f.tokens['mcm.kisumu'], {
  c: 'pdcaDiscussions', id: 'pdm-probe-2', set: { text: 'Synthetic: actually I was wrong' } });
ok('a review comment cannot be rewritten afterwards',
  rewriteThread.includes('pdca_discussion_immutable'), JSON.stringify(rewriteThread));

/* Removal is not rewriting. A delete leaves a tombstone naming who removed what
   and when, which is a record; a rewrite leaves nothing. An earlier version of
   this rule refused both, and v6123-malformed-delete-ledger caught it: the
   ledger is the correct place for a removal to be accounted for, so this suite
   asserts the difference explicitly. */
const notesBefore = (f.state().db.careNotes || []).length;
const deleteNote = await put(f.tokens['caregiver.nairobird'], { c: 'careNotes', id: 'cn-probe-1', del: true });
ok('a care note may be removed, and the ledger records it',
  deleteNote.length === 0 && (f.state().db.careNotes || []).length === notesBefore - 1,
  JSON.stringify(deleteNote));

/* ---- the list itself is accounted for -----------------------------------
   The point of this suite is that the set does not drift. Every collection the
   shipped modules write must be either named in a server guard or listed here
   with the reason it is not. */
const fs2 = await import('node:fs');
const path2 = await import('node:path');
const root2 = path2.resolve(import.meta.dirname, '..', '..');
const mods = [...fs2.readFileSync(path2.join(root2, 'v6', 'test', 'modules.js'), 'utf8')
  .matchAll(/'([\w.]+\.js)'/g)].map((m) => m[1]);
const writes = new Set();
for (const mod of mods) {
  let src;
  try { src = fs2.readFileSync(path2.join(root2, 'v6', 'src', mod), 'utf8'); } catch { continue; }
  for (const m of src.matchAll(/DB\.db\.(\w+)\.push\(/g)) writes.add(m[1]);
  for (const m of src.matchAll(/DB\.db\.(\w+)\s*=\s*[\[{]/g)) writes.add(m[1]);
}
const server = fs2.readFileSync(path2.join(root2, 'api', 'index.js'), 'utf8');
/* Everything the server names as governed: the per-collection refusal
   functions, the capability table, and the patient-linked set (which is a
   spread with careWorkflow.OWNED inside it, so it is read as text). */
const guarded = new Set([
  ...[...server.matchAll(/patch\.c\s*!==\s*'(\w+)'/g)].map((m) => m[1]),
  ...[...server.matchAll(/\['(\w+)',\s*'[\w.]+'\]/g)].map((m) => m[1]),
  ...[...server.matchAll(/'([a-zA-Z]+)'\s*,\s*'\w+'[^\]]*\]\)/g)].map((m) => m[1]),
]);
const plcStart = server.indexOf('const PATIENT_LINKED_COLLECTIONS');
const plcEnd = server.indexOf(']);', plcStart);
for (const m of server.slice(plcStart, plcEnd).matchAll(/'([a-zA-Z]+)'/g)) guarded.add(m[1]);
/* Named in the care-workflow module's owned list, which the set spreads in. */
const workflowSrc = fs2.readFileSync(path2.join(root2, 'v6', 'src', 'care_workflow.js'), 'utf8');
for (const m of workflowSrc.matchAll(/OWNED\s*=\s*Object\.freeze\(\[([^\]]*)\]/g)) {
  for (const x of m[1].matchAll(/'([a-zA-Z]+)'/g)) guarded.add(x[1]);
}
/* Collections that are deliberately client-owned on the shared path: the audit
   trail, the account directory (its own guards), the reference registers, and
   the advisory feed. Listed so the reason is a decision recorded here rather
   than an omission.

   `meta` used to be on this list and is deliberately off it now: it is not
   application data but the envelope the whole client reads its version, label
   and reference-master digest from. Measured, one patch from a caregiver turned
   `db.meta` into `[{evil:'yes'}]`. It has a server rule of its own
   (metaWriteRefusal), so naming it here would hide that. */
for (const c of ['audit', 'users', 'mondayAgendas', 'publicFeed', 'clinicAppointments']) guarded.add(c);
/* `meta` has a server rule of its own (metaWriteRefusal), written against the
   collection name rather than `patch.c`, so it is named here as governed. */
guarded.add('meta');
const unguarded = [...writes].filter((c) => !guarded.has(c)).sort();
ok('every collection the shipped code writes is accounted for',
  unguarded.length === 0, unguarded.join(', '));

/* ---- the entry gate is an allow-list, and it must still admit the tree ----
   `collectionWriteRefusal` returned '' when a collection was absent from the
   capability table, so any invented name was stored: measured, a caregiver
   wrote `totallyNewCollection` and it landed. The gate is now
   CLIENT_WRITABLE_COLLECTIONS, and this is the check that keeps it honest in
   both directions - every shipped write is either intentionally client-writable
   or named as server-owned, and the client allow-list cannot quietly shrink to
   a handful of names. */
const allowMatch = server.match(/const CLIENT_WRITABLE_COLLECTIONS = new Set\(\[([\s\S]*?)\]\);/);
const serverOnlyMatch = server.match(/const SERVER_STATE_ONLY = new Set\(\[([\s\S]*?)\]\);/);
ok('the client allow-list is present in the server', Boolean(allowMatch));
ok('the server-only list is present', Boolean(serverOnlyMatch));
if (allowMatch) {
  const allow = new Set([...allowMatch[1].matchAll(/'([A-Za-z]\w*)'/g)].map((m) => m[1]));
  const serverOnly = new Set(serverOnlyMatch ? [...serverOnlyMatch[1].matchAll(/'([A-Za-z]\w*)'/g)].map((m) => m[1]) : []);
  const left = [...writes].filter((c) => !allow.has(c) && !serverOnly.has(c)).sort();
  ok('every shipped write is classified as client-writable or server-owned',
    left.length === 0, left.join(', '));
  ok('activation and emergency codes are server-owned, not client-writable',
    ['pendingActivations','emergencyCodes'].every(c => serverOnly.has(c) && !allow.has(c)));
  ok('the allow-list is a list of this tree, not a stub', allow.size > 50, `${allow.size} names`);
  ok('it names the three collections that had no rule before',
    ['delegations', 'mondayDepartmentUpdates', 'meta'].every((c) => allow.has(c)),
    ['delegations', 'mondayDepartmentUpdates', 'meta'].filter((c) => !allow.has(c)).join(', '));
  ok('and it does not admit an invented collection',
    !allow.has('totallyNewCollection') && !allow.has('syntheticRows'));
}

/* Legacy handovers are not authority and can contain patient notes. Only the
   screen's county-scoped summary fields should leave the shared service. */
const handoverRoles=server.match(/const LEGACY_HANDOVER_ROLES = new Set\(\[([^\]]*)\]\)/);
const baseline=JSON.parse(fs2.readFileSync(path2.join(root2,'v6/test/capability-baseline.json'),'utf8'));
ok('legacy handover readers match the pinned client capability',!!handoverRoles && JSON.stringify([...handoverRoles[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort())===JSON.stringify(Object.keys(baseline).filter(role=>baseline[role].includes('handover.use')).sort()));
const globalLiteral=server.match(/const LEGACY_HANDOVER_GLOBAL_ROLES = new Set\(\[([^\]]*)\]\)/);
const {makeCtx}=createRequire(import.meta.url)('./dom.js');
const {run:uiRun}=makeCtx({setTimeout:()=>0});
const uiGlobal=JSON.parse(uiRun(`JSON.stringify(ROLES.filter(r=>r.scope&&(r.scope.geo==='global'||r.scope.crossCounty)).map(r=>r.id))`));
ok('global handover audience matches the client role geography',!!globalLiteral && JSON.stringify([...globalLiteral[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort())===JSON.stringify(uiGlobal.filter(role=>baseline[role]?.includes('handover.use')).sort()));
f.change(s=>{s.db.handoverPackets=[
 {id:'handover-own',countyId:'kisumu',staffName:'Synthetic own staff',deliverables:'SYNTHETIC-FREE-TEXT-SECRET',patientHandoverRows:[{action:'SYNTHETIC-OWN-PATIENT-SECRET'}],unlisted:'SYNTHETIC-UNLISTED-SECRET'},
 {id:'handover-foreign',countyId:'homabay',staffName:'Synthetic foreign staff',patientHandoverRows:[{action:'SYNTHETIC-FOREIGN-PATIENT-SECRET'}]},
 {id:'handover-ambiguous',countyId:'kisumu',staffName:'Synthetic duplicate'}, {id:'handover-ambiguous',countyId:'kisumu',staffName:'Synthetic duplicate'}
];});
for(const route of ['state','state/collection?name=handoverPackets']) {
  const read=await f.call(route,{token:f.tokens['caregiver.nairobird']});
  const text=JSON.stringify(read.body);
  ok('handover read retains the in-county summary',read.status===200 && text.includes('Synthetic own staff'),route);
  ok('handover read excludes foreign, duplicate, free-text and nested patient details',!/Synthetic foreign staff|Synthetic duplicate|SYNTHETIC-OWN-PATIENT-SECRET|SYNTHETIC-FOREIGN-PATIENT-SECRET|SYNTHETIC-UNLISTED-SECRET|SYNTHETIC-FREE-TEXT-SECRET/.test(text) && text.includes('Withheld pending privacy review'),route);
}
const fastHandover=await f.call('state?fast=1',{token:f.tokens['caregiver.nairobird']});
ok('fast state does not disclose foreign or nested handover data',!/Synthetic foreign staff|SYNTHETIC-OWN-PATIENT-SECRET|SYNTHETIC-FOREIGN-PATIENT-SECRET|SYNTHETIC-FREE-TEXT-SECRET/.test(JSON.stringify(fastHandover.body)));
const globalHandover=await f.call('state',{token:f.tokens.chief});
ok('global handover reader retains both county summaries',JSON.stringify(globalHandover.body).includes('Synthetic own staff') && JSON.stringify(globalHandover.body).includes('Synthetic foreign staff'));
ok('even global summaries omit nested patient details',!/SYNTHETIC-OWN-PATIENT-SECRET|SYNTHETIC-FOREIGN-PATIENT-SECRET/.test(JSON.stringify(globalHandover.body)));
const noHandover=await f.call('state',{token:f.tokens['synthetic-intl.localtest']});
ok('a role without handover authority receives no handover summaries',!/Synthetic own staff|Synthetic foreign staff/.test(JSON.stringify(noHandover.body)));
f.change(s=>{s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides={deny:['handover.use']};});
const deniedHandover=await f.call('state',{token:f.tokens['caregiver.nairobird']});
ok('explicit handover denial withholds summaries',!JSON.stringify(deniedHandover.body).includes('Synthetic own staff'));
f.change(s=>{delete s.db.users.find(u=>u.username==='caregiver.nairobird').permOverrides;});
for(const patch of [{c:'handoverPackets',id:'handover-foreign',set:{status:'forged'}},{c:'handoverPackets',id:'new-handover',set:{countyId:'kisumu'}},{c:'handoverPackets',id:'handover-own',del:true}]) {
  const refusal=await put(f.tokens['caregiver.nairobird'],patch);
  ok('generic legacy handover writes are paused',refusal.includes('legacy_claim_workflow_paused'),JSON.stringify(refusal));
}
let handoverRev=f.state().rev;
f.change(s=>{s.rev=handoverRev+1;s.deltas=[{rev:s.rev,patches:[{c:'handoverPackets',id:'handover-foreign',set:{staffName:'SYNTHETIC-OLD-HIDDEN'}}]}];});
const handoverDelta=await f.call('state?since='+handoverRev,{token:f.tokens['caregiver.nairobird']});
ok('hidden handover delta requests scoped refresh without leaking old contents',handoverDelta.body.requiresScopedRefresh===true && !JSON.stringify(handoverDelta.body).includes('SYNTHETIC-OLD-HIDDEN'));
handoverRev=f.state().rev;
f.change(s=>{s.rev=handoverRev+1;s.deltas=[{rev:s.rev,patches:[{c:'handoverPackets',id:'handover-own',set:{deliverables:'SYNTHETIC-OLD-PRIVATE'},before:{deliverables:'SYNTHETIC-OLD-PRIVATE'}}]}];});
const visibleDelta=await f.call('state?since='+handoverRev,{token:f.tokens['caregiver.nairobird']});
ok('visible handover delta contains only the current projected summary',JSON.stringify(visibleDelta.body).includes('Synthetic own staff') && !/SYNTHETIC-OLD-PRIVATE|SYNTHETIC-FREE-TEXT-SECRET|SYNTHETIC-OWN-PATIENT-SECRET/.test(JSON.stringify(visibleDelta.body)));

/* Neither of these legacy collections has an interactive writer in this
   client. Their old contents are retained and generic claims are paused. */
f.change(s=>{s.db.ceremonies=[{id:'synthetic-ceremony',note:'Synthetic retained ceremony'}];s.db.workflowActionsLog=[{id:'synthetic-workflow',note:'Synthetic retained workflow log'}];});
for(const collection of ['ceremonies','workflowActionsLog']) {
  const id=collection==='ceremonies'?'synthetic-ceremony':'synthetic-workflow';
  for(const patch of [{c:collection,id:'synthetic-fake',set:{note:'Synthetic forged'}},{c:collection,id,set:{note:'Synthetic rewrite'}},{c:collection,id,del:true}]) {
    const refusal=await put(f.tokens['caregiver.nairobird'],patch);
    ok('generic legacy evidence mutation is paused',refusal.includes('legacy_claim_workflow_paused'),JSON.stringify(refusal));
  }
  const chiefRefusal=await put(f.tokens.chief,{c:collection,id:'synthetic-chief-forgery',set:{note:'Synthetic forged'}});
  ok('the Chief cannot manufacture legacy evidence through generic writes',chiefRefusal.includes('legacy_claim_workflow_paused'),JSON.stringify(chiefRefusal));
  ok('the existing legacy evidence is retained',f.state().db[collection].length===1 && /retained/.test(f.state().db[collection][0].note));
}
const legacyRead=await f.call('state',{method:'GET',token:f.tokens['caregiver.nairobird']});
ok('pausing legacy evidence writes leaves existing reads unchanged',/Synthetic retained ceremony/.test(JSON.stringify(legacyRead.body)) && /Synthetic retained workflow log/.test(JSON.stringify(legacyRead.body)));

/* No shipped workflow writes the legacy consent collection; generic patches
   must not manufacture or erase consent evidence, even for a privileged user. */
f.change(s=>{s.db.consents=[{id:'synthetic-consent',status:'legacy',note:'Synthetic retained consent'}];});
for(const user of ['caregiver.nairobird','chief']) {
  for(const p of [
    {c:'consents',id:'forged-consent',set:{id:'forged-consent',status:'active'}},
    {c:'consents',id:'synthetic-consent',set:{status:'withdrawn'}},
    {c:'consents',id:'synthetic-consent',del:true}
  ]){
    const refusal=await put(f.tokens[user],p);
    ok('generic legacy consent writes are paused for every tested role',refusal.includes('consent_registry_workflow_paused'),JSON.stringify(refusal));
  }
}
ok('the existing legacy consent is retained unchanged',f.state().db.consents.length===1 && f.state().db.consents[0].status==='legacy');
const consentRead=await f.call('state',{method:'GET',token:f.tokens['caregiver.nairobird']});
ok('pausing legacy consent writes does not silently alter reads',JSON.stringify(consentRead.body).includes('Synthetic retained consent'));

/* The co-work screen has a defined audience. This coarse guard does not
   attest either signature; it only blocks outsiders from writing the row. */
const coworkPatch={c:'coWorkBatches',id:'synthetic-cowork',set:{id:'synthetic-cowork',domain:'Synthetic batch',status:'pending_crosscheck',fields:[],verifiedAdmin:null,verifiedIntl:null}};
const coworkDenied=await put(f.tokens['caregiver.nairobird'],coworkPatch);
ok('a caregiver cannot create a co-work batch', coworkDenied.includes('cowork_access_required'), JSON.stringify(coworkDenied));
ok('the refused co-work batch was not stored', !(f.state().db.coWorkBatches||[]).some(x=>x.id==='synthetic-cowork'));
const coworkAllowed=await put(f.tokens.chief,coworkPatch);
ok('the administration-side co-work audience can still create a batch', coworkAllowed.length===0, JSON.stringify(coworkAllowed));
const coworkRead=await f.call('state',{method:'GET',token:f.tokens['caregiver.nairobird']});
ok('the write-only co-work guard does not change existing reads',JSON.stringify(coworkRead.body).includes('Synthetic batch'));
const coworkRewrite=await put(f.tokens['caregiver.nairobird'],{c:'coWorkBatches',id:'synthetic-cowork',set:{status:'committed',verifiedAdmin:{by:'forged'},verifiedIntl:{by:'forged'}}});
ok('a caregiver cannot forge a committed batch and its two signatures',coworkRewrite.includes('cowork_access_required'),JSON.stringify(coworkRewrite));
ok('the original batch remains pending', f.state().db.coWorkBatches.find(x=>x.id==='synthetic-cowork')?.status==='pending_crosscheck');
for(const set of [{verifiedAdmin:{by:'forged'}},{verifiedIntl:{by:'forged'}},{status:'committed'},{committedBy:'forged'}]) {
  const refusal=await put(f.tokens.chief,{c:'coWorkBatches',id:'synthetic-cowork',set});
  ok('an authorized actor cannot forge a shared co-work approval or commit',refusal.includes('cowork_approval_workflow_paused'),JSON.stringify(refusal));
}
const deleteCowork=await put(f.tokens.chief,{c:'coWorkBatches',id:'synthetic-cowork',del:true});
ok('generic co-work deletion is paused',deleteCowork.includes('cowork_approval_workflow_paused'),JSON.stringify(deleteCowork));
const draftUpdate=await put(f.tokens.chief,{c:'coWorkBatches',id:'synthetic-cowork',set:{domain:'Synthetic draft updated'}});
ok('authorized unsigned draft edits remain available',draftUpdate.length===0,JSON.stringify(draftUpdate));

/* An existing patient calendar row must not lose its scope just because the
   incoming patch removes or substitutes its patient link. */
f.change(s => { s.db.calendarEvents.push(
  {id:'calendar-foreign',kind:'planned_visit',patientId:'homa',countyId:'homabay',title:'Synthetic foreign original'},
  {id:'calendar-own',kind:'planned_visit',patientId:'long',countyId:'kisumu',title:'Synthetic own original'}
); });
for (const set of [{patientId:null,kind:'misc',title:'Synthetic overwrite'}, {patientId:'long',title:'Synthetic rebind'}]) {
  const refusal = await put(f.tokens['caregiver.nairobird'], {c:'calendarEvents',id:'calendar-foreign',set});
  ok('a hidden patient calendar event cannot be rewritten by removing or changing its link', refusal.includes('clinical_scope_denied'), JSON.stringify(refusal));
}
ok('the hidden event remains unchanged', f.state().db.calendarEvents.find(e=>e.id==='calendar-foreign')?.title==='Synthetic foreign original');
const ownCalendar = await put(f.tokens['caregiver.nairobird'], {c:'calendarEvents',id:'calendar-own',set:{title:'Synthetic own update'}});
ok('an in-scope clinical writer may update an in-scope calendar event', ownCalendar.length===0, JSON.stringify(ownCalendar));
const meetingRefusal = await put(f.tokens['caregiver.nairobird'], {c:'calendarEvents',id:'synthetic-meeting',set:{kind:'meeting'}});
ok('the existing meeting manager refusal remains distinct', meetingRefusal.includes('meeting_manager_required'), JSON.stringify(meetingRefusal));

const fxIntl=await clinicalFixture({extraAccounts:[{id:'fx-intldata',username:'synthetic-intldata.localtest',roleId:'intldata',countyId:'kisumu',areaIds:[]}]});
const intlResult=await fxIntl.call('state',{method:'PUT',token:fxIntl.tokens['synthetic-intldata.localtest'],body:{patches:[coworkPatch]}});
ok('the international data workspace audience can still create a batch',(intlResult.body.rejected||[]).length===0,JSON.stringify(intlResult.body.rejected));

console.log(`\n${passed} collection write authority checks passed\n`);
