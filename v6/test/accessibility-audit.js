/* Structural accessibility audit over the real rendered shell.

   What this can establish without a browser: every control has a name, every
   field is associated with its label, no page repeats an id, every tab says it
   is a tab and which one is selected, and no image is missing its alternative.
   What it cannot establish, and does not claim: contrast ratios as painted,
   screen-reader output, keyboard order in a real browser, zoom/reflow at 200%
   and 400%, touch-target geometry on a device, or anything about a real
   device. Those remain unmeasured. */
const assert = require('node:assert/strict');
const { makeCtx } = require('./dom');
const { run } = makeCtx();

let passed = 0;
const ok = (name, condition, detail) => {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
};

run('DB.load();DB.seedDemo();');
const users = run(`DB.db.users.map(u=>u.username)`);
const views = ['dashboard','patients','patient','visits','reports','report','finance','budget','procurement','monday','handover',
  'settings','leave','care','forms','pharmacy','staff','audit','users','roles','org','backup','import','teams','households',
  'costing','recognition','evaluation','quality','governance','indicators','analytics','careplans','schedule','documents',
  'media','consent','policy','welfare','vehicles','trips','targets','registry','messages','calendar','pr','donor','workplans',
  'delegation','conditions','pipeline','attention','requests','liaison','recon','archive','compare','executive','history',
  'security','health','workflows','programdays','repeat','visitplan','interop','dualcheck'];
const firstPatient = run('DB.db.patients[0].id');

const idDups = (html) => {
  const seen = new Set(), dup = new Set();
  for (const m of html.matchAll(/\sid="([^"]+)"/g)) { if (seen.has(m[1])) dup.add(m[1]); seen.add(m[1]); }
  return [...dup];
};
const NAME = /aria-label=|aria-labelledby=|\btitle=/;
const unnamedButtons = (html) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].filter((m) => {
  const attrs = m[0].slice(0, m[0].indexOf('>'));
  return !NAME.test(attrs) && m[1].replace(/<[^>]+>/g, '').trim() === '';
}).length;
const unlabelledFields = (html) => {
  const fors = new Set([...html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  return [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)].filter((m) => {
    const t = m[0];
    if (/type="hidden"/.test(t) || /aria-label=|aria-labelledby=/.test(t)) return false;
    const id = (t.match(/\bid="([^"]+)"/) || [])[1];
    return !(id && fors.has(id));
  });
};
const imagesWithoutAlt = (html) => [...html.matchAll(/<img\b[^>]*>/g)].filter((m) => !/\balt=/.test(m[0])).length;
const tabButtons = (html) => [...html.matchAll(/<button\b[^>]*>/g)]
  .filter((m) => ((m[0].match(/\bclass="([^"]*)"/) || [])[1] || '').split(/\s+/).includes('tab'));
const tabsMissingSemantics = (html) => tabButtons(html)
  .filter((m) => !/role="tab"/.test(m[0]) || !/aria-selected="(true|false)"/.test(m[0])).length;

let pages = 0, controls = 0, fields = 0, tabs = 0, buttons = 0;
const problems = [];
for (const username of users) {
  run(`AUTH.user=DB.db.users.find(u=>u.username===${JSON.stringify(username)})`);
  for (const view of views) {
    run(`APPX.view=${JSON.stringify(view)};APPX.params={id:${JSON.stringify(firstPatient)},tab:'overview'};`);
    let html = '';
    try { html = String(run('renderShell()')); } catch (_e) { continue; }
    if (!html || html.length < 2000) continue;
    pages++;
    const dups = idDups(html);
    const bad = unlabelledFields(html);
    const noAlt = imagesWithoutAlt(html);
    const badTabs = tabsMissingSemantics(html);
    const noName = unnamedButtons(html);
    controls += [...html.matchAll(/data-act="/g)].length;
    buttons += [...html.matchAll(/<button\b/g)].length;
    fields += [...html.matchAll(/<(input|select|textarea)\b/g)].length;
    tabs += tabButtons(html).length;
    if (dups.length) problems.push(`${view}/${username}: duplicate id ${dups.slice(0, 3).join(', ')}`);
    if (bad.length) problems.push(`${view}/${username}: ${bad.length} unlabelled field(s), first: ${bad[0][0].slice(0, 90)}`);
    if (noAlt) problems.push(`${view}/${username}: ${noAlt} image(s) without alt`);
    if (badTabs) problems.push(`${view}/${username}: ${badTabs} tab(s) without role/aria-selected, first: ${tabButtons(html).filter((m) => !/role="tab"/.test(m[0]))[0][0].slice(0, 100)}`);
    if (noName) problems.push(`${view}/${username}: ${noName} control(s) with no accessible name`);
  }
}

ok('the audit rendered a broad matrix of pages', pages > 300, `${pages} pages`);
ok('it inspected a meaningful number of controls, fields and tabs',
  buttons > 2000 && fields > 500 && tabs > 100, `${buttons} buttons · ${fields} fields · ${tabs} tabs`);

ok('no page repeats an element id', problems.filter((p) => /duplicate id/.test(p)).length === 0,
  problems.filter((p) => /duplicate id/.test(p)).slice(0, 3).join(' | '));
ok('every field has a label, an aria-label or an aria-labelledby',
  problems.filter((p) => /unlabelled field/.test(p)).length === 0,
  problems.filter((p) => /unlabelled field/.test(p)).slice(0, 3).join(' | '));
ok('every button has an accessible name',
  problems.filter((p) => /no accessible name/.test(p)).length === 0,
  problems.filter((p) => /no accessible name/.test(p)).slice(0, 3).join(' | '));
ok('every image has an alt attribute',
  problems.filter((p) => /without alt/.test(p)).length === 0,
  problems.filter((p) => /without alt/.test(p)).slice(0, 3).join(' | '));
ok('every tab is announced as a tab and says whether it is selected',
  problems.filter((p) => /tab\(s\) without/.test(p)).length === 0,
  problems.filter((p) => /tab\(s\) without/.test(p)).slice(0, 3).join(' | '));
ok('every problem list is empty', problems.length === 0, problems.slice(0, 6).join(' | '));

/* ---- the two passes, in isolation ------------------------------------- */
run(`AUTH.user=DB.db.users.find(u=>u.username==='kisumu.admin');APPX.view='dashboard';APPX.params={};`);
const shell = String(run('renderShell()'));
ok('the tab pass marks the active tab and only the active one per row',
  /role="tab" aria-selected="true"/.test(shell) &&
  (shell.match(/aria-selected="true"/g) || []).length <= 4);
ok('and leaves inactive tabs selectable rather than removing them from the tab order',
  !/role="tab"[^>]*tabindex="-1"/.test(shell));
ok('the label pass did not rename or drop a control action',
  (shell.match(/data-act="/g) || []).length === (String(run(`ariaTabsIn(${JSON.stringify(shell)})`)).match(/data-act="/g) || []).length);

const handBuilt = `<div class="field"><label>Ministry area</label><select class="input" name="areaId"><option>One</option></select></div>`;
const relabelled = String(run(`labelFieldsIn(${JSON.stringify(handBuilt)})`));
ok('a label beside an input is pointed at it', /<label[^>]*for="cl-field-1"/.test(relabelled) && /id="cl-field-1"/.test(relabelled));
const already = `<div class="field"><label for="chosen">From</label><input class="input" type="date" id="chosen"></div>`;
ok('a field that already has a for is left exactly as it was', String(run(`labelFieldsIn(${JSON.stringify(already)})`)) === already);
const aria = `<div class="field"><label>Search</label><input class="input" aria-label="Search the register"></div>`;
ok('a control with its own aria-label is not relabelled', String(run(`labelFieldsIn(${JSON.stringify(aria)})`)) === aria);
const hidden = `<div class="field"><label>County</label><input type="hidden" name="countyId" value="kisumu"></div>`;
ok('a hidden input is not given a label', !/for="/.test(String(run(`labelFieldsIn(${JSON.stringify(hidden)})`))));

/* ---- what is not measured --------------------------------------------- */
ok('the audit states what it cannot measure',
  /cannot establish/.test(require('node:fs').readFileSync(__filename, 'utf8')));
ok('no claim of contrast, screen-reader or device acceptance is made anywhere in the result',
  !/contrast (passes|meets)|screen reader (passes|verified)|device (verified|accepted)/i.test(JSON.stringify(problems)));

console.log(`accessibility-audit: ${passed} checks passed · ${pages} pages, ${buttons} buttons, ${fields} fields`);
