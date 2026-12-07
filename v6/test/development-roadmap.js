/* Verify both request registers remain discoverable in the development app. */
const assert=require('node:assert/strict');const {makeCtx}=require('./dom');
const window={CARELINK_DEVELOPMENT_WORKSPACE:true,addEventListener(){},scrollTo(){},print(){}};
const {run}=makeCtx({window});
assert.equal(run('DEVELOPMENT_REQUESTS.length'),17);assert.equal(run('DEVELOPMENT_PENDING.length'),22);
run(`globalThis.options=null;openModal=o=>options=o;ACTIONS['dev-roadmap']();`);
const html=run('options.body');assert.match(html,/Recent 17-point request/);assert.match(html,/Broader 22-area register/);
for(const title of ['Shared sync and recovery','Staff inventory borrowing','Secure documents and sharing','Staff welfare','Handwriting and signatures','Sessions, performance and release assurance'])assert.ok(html.includes(title),title);
assert.match(html,/work list, not a completion claim/);assert.match(html,/data-act="dev-roadmap-open"/);
const hosted=makeCtx();hosted.run(`globalThis.options=null;openModal=o=>options=o;ACTIONS['dev-roadmap']();`);assert.equal(hosted.run('options'),null);
console.log('Development roadmap: both request registers, work-in-progress labels and hosted isolation passed.');
