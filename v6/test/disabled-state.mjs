/* A control that cannot be pressed has to say why.

   `disabled` removes a button from the tab order, so any explanation rendered
   inside it is never reached by a screen reader. A disabled control with no
   accessible name beyond its label states only that it will not work, never
   what would make it work — and the pager, which is the same three buttons on
   every console page, was 105 of them: "Previous" on page one, "Next" on the
   last page, "Back" when no earlier page exists.

   The fix is deliberately narrow: a title on the disabled branch, inherited by
   the shared builders in pager.js so the whole console is covered at once.
   Enabled controls were already correct and are not touched.

   accessibility-audit.js checks that every control has a name, a label, and
   tab semantics. It does not check state, which is why this is separate. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

const { makeCtx } = require('./dom.js');
const { run } = makeCtx();
run('DB.load(false)');

/* A button is explained when it carries any of these. aria-label counts: it is
   announced on focus in browsers that keep a disabled control focusable, and a
   title is announced by the rest. */
const EXPLAINED = /title="[^"]{3,}"|aria-label="[^"]{3,}"|aria-describedby="[^"]+"/;

const roleIds = run('ROLES.map(r=>r.id)').slice().sort();
let measured = 0, disabledSeen = 0, pages = 0;
const unexplained = [];

for (const roleId of roleIds) {
  const userId = run(`(function(){
      var u=(DB.db.users||[]).find(function(x){return x.roleId===${JSON.stringify(roleId)} && x.status==='active';});
      return u ? u.id : null;
    })()`);
  if (!userId) continue;

  const views = run(`(function(){
      var u=DB.db.users.find(function(x){return x.id===${JSON.stringify(userId)};});
      AUTH.user=u;
      var out=[];
      (navModel(u)||[]).forEach(function(g){ (g.items||[]).forEach(function(it){ if(it.show) out.push(it.id); }); });
      return out;
    })()`);

  for (const view of views) {
    let html = '';
    try { html = String(run(`APPX.view=${JSON.stringify(view)};APPX.params={};renderShell()`)); }
    catch (_e) { continue; }
    if (!html || html.length < 2000) continue;
    pages++;
    const re = /<button\b[^>]*\bdisabled\b[^>]*>/g;
    let m;
    while ((m = re.exec(html))) {
      disabledSeen++;
      if (!EXPLAINED.test(m[0])) {
        if (unexplained.length < 12) unexplained.push(`${roleId}/${view} :: ${m[0].replace(/\s+/g, ' ').slice(0, 130)}`);
        measured++;
      }
    }
  }
}

/* The measurement guard. A check that passes while inspecting nothing is not
   evidence — this batch already produced one of those by reading
   navModel(u).groups when navModel returns the array directly. */
ok(pages > 300, 'the render reached the console pages', `only ${pages} pages rendered`);
ok(disabledSeen > 1000, 'there are disabled controls to inspect',
  `only ${disabledSeen} found — the scan would otherwise pass by finding nothing`);

ok(unexplained.length === 0,
  'every disabled control states why it cannot be pressed',
  `${measured} without a stated reason: ` + unexplained.join('; '));

/* The shared builder is where the console-wide fix lives, so its own behaviour
   is pinned directly rather than inferred from a rendered page. */
run(`AUTH.user=DB.db.users.find(function(u){return u.status==='active';})`);
const built = String(run(`PAGER.b('go','Next','',null,true,'','This is the last page of your console')`));
ok(/\bdisabled\b/.test(built), 'the builder still disables when asked to');
ok(/title="This is the last page of your console"/.test(built),
  'the builder carries the reason onto the disabled button', built.slice(0, 140));
const enabled = String(run(`PAGER.b('go','Next','',null,false,'')`));
ok(!/\bdisabled\b/.test(enabled), 'an enabled control is not disabled by the builder');
ok(!/title="undefined"/.test(enabled), 'an enabled control does not inherit a stray title');

console.log(`\n${checks - failed}/${checks} disabled-state checks passed`);
console.log(`${pages} pages rendered · ${disabledSeen} disabled controls inspected`);
process.exit(failed ? 1 : 0);
