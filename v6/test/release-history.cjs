const assert=require('node:assert/strict');
const {makeCtx}=require('./dom');
const {run}=makeCtx();
run("DB.load(); DB.seedDemo(); AUTH.user=DB.db.users.find(u=>u.username==='chief.admin');");
const initial=run("DEV_CONSOLE.render(AUTH.user,{tab:'vcs'})");
assert.ok(initial.includes('Institutional Release History'));
assert.ok(initial.includes('Version reference reconciled locally'));
assert.ok(initial.includes('Loaded build'));
assert.ok(!initial.includes('Production Active'));
const html=run(`(()=>{
 VERSION_CONTROL.RELEASES.unshift(
  {tag:'synthetic-notes',date:'',channel:'test',schema:6,notes:'Synthetic notes <img src=x onerror=alert(1)>'},
  {tag:'synthetic-summary',date:'',channel:'test',schema:6,summary:'Synthetic summary <script>alert(1)</script>',notes:'ignored notes'},
  {tag:'synthetic-empty',date:'',channel:'test',schema:6});
 return DEV_CONSOLE.render(AUTH.user,{tab:'vcs'});
})()`);
assert.ok(html.includes('Synthetic notes &lt;img src=x onerror=alert(1)&gt;'));
assert.ok(html.includes('Synthetic summary &lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
assert.ok(!html.includes('<script>alert(1)</script>'));
assert.ok(!html.includes('ignored notes'));
assert.ok(html.includes('No summary recorded'));
console.log('Release history renders summary or notes as escaped text, with an explicit missing-description fallback.');
