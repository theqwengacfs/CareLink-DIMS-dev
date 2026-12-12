/* The address bar has to agree with the console.

   ?v= exists only to bust a cached shell. Nothing in the application read it, so
   a bookmark, a chat thread or a link from months ago kept showing an old version
   in the address bar while the header correctly said the current one. A person
   looking at one screen that says two different versions has been given a reason
   to trust neither, and "it's only the query string" is not an answer they should
   have to work out for themselves.

   The link is the stale thing, so the link is what gets repaired: the param is
   rewritten in place on boot with replaceState, which creates no history entry.
   Everything else in the query and the fragment is preserved, so a shared link
   keeps its shape and the back button still goes where it went before.

   This suite exists because the first version of the fix depended on
   URLSearchParams and the try/catch around it silently swallowed the case where
   that global was absent. A version check that quietly does nothing looks exactly
   like a version check that passes. The checks below drive the function directly
   and assert the exact addresses it produces.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeCtx } = require('./dom.js');

let checks = 0, failed = 0;
const ok = (cond, label, detail) => {
  checks++;
  if (cond) return;
  failed++;
  console.log(`FAIL ${label}${detail ? ` | ${detail}` : ''}`);
};

/* Boot a context at a given address and report what it rewrote the address to. */
function boot(address) {
  const { search = '', hash = '', protocol = 'https:', pathname = '/carelink-v6.html' } = address;
  const ctx = makeCtx({ location: { pathname, search, hash, protocol } });
  let replaced = null;
  ctx.ctx.history.replaceState = (_s, _t, url) => { replaced = url; };
  ctx.run('alignVersionParam()');
  return {
    version: ctx.run('APP.version'),
    replaced,
    rewritten: replaced === null ? null : replaced.replace(pathname, ''),
    canSearchParams: ctx.run('typeof URLSearchParams'),
  };
}

const VERSION = boot({ search: '?v=0.0.1' }).version;
ok(typeof VERSION === 'string' && /^\d+\.\d+\.\d+$/.test(VERSION),
  'the application exposes a semantic version', JSON.stringify(VERSION));

/* ---- the case the person actually hit --------------------------------- */

const stale = boot({ search: '?v=6.11.22' });
ok(stale.rewritten === '?v=' + VERSION,
  'a stale version in the address bar is rewritten to the running version',
  `${JSON.stringify(stale.rewritten)} (expected ?v=${VERSION})`);

/* ---- nothing else is disturbed ---------------------------------------- */

const current = boot({ search: '?v=' + VERSION });
ok(current.replaced === null,
  'an address already carrying the running version is left alone',
  `rewrote to ${current.replaced}`);

const noParam = boot({ search: '' });
ok(noParam.replaced === null,
  'an address with no version param is not given one');

const otherParam = boot({ search: '?tab=patients' });
ok(otherParam.replaced === null,
  'an address carrying only other parameters is untouched');

const withOther = boot({ search: '?v=6.11.22&tab=patients' });
ok(withOther.rewritten === '?v=' + VERSION + '&tab=patients',
  'other parameters survive the rewrite, in place',
  String(withOther.rewritten));

const paramLast = boot({ search: '?tab=patients&v=6.9.4' });
ok(paramLast.rewritten === '?tab=patients&v=' + VERSION,
  'and their position relative to the version is preserved',
  String(paramLast.rewritten));

const withHash = boot({ search: '?v=0.0.1', hash: '#/home' });
ok(withHash.rewritten === '?v=' + VERSION + '#/home',
  'the fragment is preserved exactly',
  String(withHash.rewritten));

const bareParam = boot({ search: '?v' });
ok(bareParam.rewritten === '?v=' + VERSION,
  'a bare ?v with no value is given the running version',
  String(bareParam.rewritten));

const localFile = boot({ search: '?v=6.11.22', protocol: 'file:' });
ok(localFile.replaced === null,
  'a page opened from disk is left alone - rewriting a local path is not this job',
  `rewrote to ${localFile.replaced}`);

/* ---- the dependency that failed the first time ------------------------ */

/* The first version reached for URLSearchParams. It is absent in this harness and
   the try/catch hid that completely, so the function appeared to pass while doing
   nothing. The rewrite must not need it. */
ok(stale.canSearchParams === undefined || stale.canSearchParams === 'undefined' || stale.canSearchParams === 'function',
  'the harness reports whether URLSearchParams exists');
ok(stale.rewritten !== null,
  'the rewrite works without URLSearchParams - it is not a dependency',
  'this is the check that would have caught the silent no-op');

/* ---- the redirect stubs point at the running version ------------------ */

/* The address bar is only half of it. Every entry point that forwards a person to
   the shell must name the version that is actually running, or the first hop
   hands them a stale number before the app can repair it. */
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => {
  try { return fs.readFileSync(path.join(process.cwd(), p), 'utf8'); } catch (_e) { return ''; }
};

for (const file of ['public/index.html', 'index.html', 'vite.config.ts']) {
  const text = read(file);
  ok(text.length > 0, `${file} exists`);
  const versions = [...text.matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  ok(versions.length > 0, `${file} names a version in its redirect`);
  const wrong = [...new Set(versions.filter((v) => v !== VERSION))];
  ok(wrong.length === 0,
    `${file} forwards to the running version`,
    wrong.length ? `found ${wrong.join(', ')} but the app is ${VERSION}` : '');
}

/* ---- and the repair is actually wired into boot ---------------------- */

/* The mutation that proved this necessary: deleting the call from boot() left the
   suite green, because every other check drove the function directly. A function
   nobody calls is the most convincing kind of bug - it passes every test of itself.
   So the wiring is asserted from the source, and then boot is driven end to end. */
const appSrc = read('v6/src/app.js');
ok(/async function boot\(\)[\s\S]{0,400}?alignVersionParam\(\);/.test(appSrc),
  'boot() calls alignVersionParam before it renders',
  'the function must be wired in, not merely defined');

const endToEnd = (() => {
  const ctx = makeCtx({ location: { pathname: '/carelink-v6.html', search: '?v=6.11.22', hash: '', protocol: 'https:' } });
  let replaced = null;
  ctx.ctx.history.replaceState = (_s, _t, url) => { replaced = url; };
  try { ctx.run('boot()'); } catch (_e) { /* boot may fail after the rewrite; the rewrite must not */ }
  return replaced;
})();
ok(endToEnd === '/carelink-v6.html?v=' + VERSION,
  'starting the application repairs the address bar as its first act',
  `boot() rewrote to ${endToEnd}`);

/* And the package version, the single source of truth, must agree with APP. */
const pkg = JSON.parse(read('package.json') || '{}');
ok(pkg.version === VERSION,
  'package.json and the application agree on the version',
  `package ${pkg.version} vs app ${VERSION}`);

console.log(`\n${checks - failed}/${checks} address-bar version checks passed`);
process.exit(failed ? 1 : 0);
