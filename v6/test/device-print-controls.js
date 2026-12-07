/* Synthetic-only checks; no printer, camera or production account is accessed. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {makeCtx}=require('./dom');
const {run,ctx}=makeCtx();
const snapshot=(navigator,width)=>JSON.parse(run(`JSON.stringify(CLIENT_UI.snapshot(${JSON.stringify({navigator,width,height:900})}))`));
assert.equal(snapshot({userAgent:'Mozilla Android 14 Mobile Chrome/130'},412).type,'phone');
assert.equal(snapshot({userAgent:'Mozilla Android 14 Chrome/130'},1024).type,'tablet');
assert.equal(snapshot({userAgent:'Macintosh Safari/17',platform:'MacIntel',maxTouchPoints:5},1024).type,'tablet');
assert.equal(snapshot({userAgent:'Windows NT Chrome/130'},1440).platform,'Windows');
assert.equal(snapshot({userAgent:'Windows NT Chrome/130'},540).layout,'compact');
assert.equal(snapshot({userAgent:'Windows NT Chrome/130'},1400).layout,'wide');
run('DB.load();DB.seedDemo();');
const originalQuery=ctx.document.querySelector.bind(ctx.document);
ctx.document.querySelector=s=>s==='#content .report-doc'?null:originalQuery(s);
// Every mapped blank form is a template, not a generated patient record.
// Physical pagination still requires browser and printer acceptance.
run(`DB.db.patients=[{name:'Synthetic stray patient',code:'SYN-STRAY'}, {id:'synthetic-patient',name:'Synthetic patient',code:'SYN-1'}];`);
for(const kind of JSON.parse(run('JSON.stringify(Object.keys(FORM_KINDS))'))){
  const spec=JSON.parse(run(`JSON.stringify(FORM_SPECS[${JSON.stringify(kind)}])`));
  const pages=[...new Set(spec.map(section=>section.page))];
  const html=run(`formDoc({kind:${JSON.stringify(kind)},status:'template',data:{}})`);
  assert.match(html,/Blank template/);assert.match(html,/Not a patient record/);
  assert.doesNotMatch(html,/Synthetic stray patient|SYN-STRAY|BLANK-/i);
  assert.doesNotMatch(html.slice(html.lastIndexOf('<b>Provenance.')),/Entered by|verified by/i);
  const values=[...html.matchAll(/<span class="dv">([\s\S]*?)<\/span>/g)].map(match=>match[1]);
  assert.equal(values.length,spec.reduce((sum,section)=>sum+section.fields.length,0),kind+' fields');
  assert.ok(values.every(value=>value===''),kind+' blank values');
  assert.equal((html.match(/class="doc-page-break"/g)||[]).length,pages.length-1,kind+' page breaks');
  assert.equal((html.match(/class="doc-foot"/g)||[]).length,pages.length,kind+' page footers');
  assert.ok(html.indexOf('class="doc-section"')<((html.indexOf('class="doc-page-break"')<0)?Infinity:html.indexOf('class="doc-page-break"')),kind+' must not break before first section');
  for(const page of pages)assert.match(html,new RegExp(`Page ${page} of ${run(`FORM_KINDS[${JSON.stringify(kind)}].pages`)}`));
  if(kind==='discharge')assert.match(html,/Only page 1 of the two-page discharge form was supplied/);
  if(kind==='minor_assessment')assert.match(html,/printed on the paper form as Page 4 of 3/);
}
const templateWithData=run(`formDoc({kind:'home_visit',id:'synthetic-form',patientId:'synthetic-patient',patientName:'Synthetic name',status:'template',data:{conditionToday:'Synthetic note'}})`);
assert.doesNotMatch(templateWithData,/synthetic-form|Synthetic patient|Synthetic name|SYN-1|Synthetic note/);
const filled=run(`formDoc({kind:'home_visit',id:'synthetic-form',patientId:'synthetic-patient',status:'submitted',enteredBy:'synthetic-user',createdAt:'2026-01-02',data:{conditionToday:'Synthetic note'}})`);
assert.match(filled,/Synthetic patient/);assert.match(filled,/synthetic-form/);assert.match(filled,/Entered by/);
assert.doesNotMatch(filled,/Blank template|Not a patient record/);
run(`globalThis.printNotices=[];toast=(...args)=>printNotices.push(args);modalStack=[];PRINT_CONTROL.source='document';PRINT_CONTROL.open('document');`);
assert.equal(run('modalStack.length'),0,'missing document must not open workspace print settings');
assert.match(run('printNotices.at(-1)[0]'),/Document unavailable/);
assert.equal(run('PRINT_CONTROL.source'),'document','missing document must not silently select the workspace');
const {run:docRun,ctx:docCtx}=makeCtx();let printRoot=null;
docCtx.document.getElementById=id=>id==='printRoot'?printRoot:null;
docCtx.document.body.appendChild=node=>{if(node.id==='printRoot')printRoot=node;};
docRun(`openModal=opts=>globalThis.printOptions=opts;modalStack=[{querySelector:s=>s==='.print-area'?{innerHTML:'<p>Synthetic selected document</p>'}:null}];PRINT_CONTROL.open('document')`);
assert.equal(docRun('PRINT_CONTROL.source'),'document');assert.equal(printRoot,null,'opening print settings does not retain a hidden document copy');
assert.equal(docRun('printOptions.sub'),'Selected document');
run('PRINT_CONTROL.open("workspace")');
assert.ok(ctx.document.querySelector('#root'));
assert.equal(run('typeof FORMS["print-settings"]'),'function');
assert.equal(run('typeof ACTIONS["do-print"]'),'function');
let printed=0,settings=null;
const modes=new Set(),events={};
ctx.document.getElementById=()=>settings;
ctx.document.head={appendChild(node){settings=node;}};
ctx.document.body.classList={add:x=>modes.add(x),remove:x=>modes.delete(x)};
ctx.window.addEventListener=(event,fn)=>{events[event]=fn;};
ctx.window.removeEventListener=(event,fn)=>{if(events[event]===fn)delete events[event];};
ctx.window.print=()=>{printed++;};
run('PRINT_CONTROL.execute("A4","landscape")');
assert.equal(printed,1);
assert.match(settings.textContent,/size:A4 landscape/);
assert.ok(modes.has('print-workspace'),'print mode stays active until the dialog finishes');
events.afterprint();assert.ok(!modes.has('print-workspace'));assert.equal(events.focus,undefined,'paired focus listener is removed after printing');
run('PRINT_CONTROL.execute("<script>","portrait")');assert.equal(printed,1,'invalid page settings do not reach CSS or printing');
const source=fs.readFileSync('v6/src/office_actions.js','utf8');
assert.ok(source.includes("window.addEventListener('afterprint',clean,{once:true})"));
assert.ok(!source.includes('setTimeout(done,800)'),'printing must not hide the document during a still-open print preview');
assert.ok(source.includes("['A4','Letter'].includes(size)"));
/* Long tables are the case item 9 names: a table that breaks across pages
   without its header repeats nothing and reads as a different table on page 2,
   and a sticky on-screen header would print once, over the page. Both are a
   stylesheet property, so they are asserted against the shipped sheet rather
   than against a browser we cannot run here. Physical printer output still
   needs a person and a printer; this only pins the rule. */
{
  /* Every shipped sheet, in the order the bundle concatenates them, so a rule
     cannot pass this check from a file the app does not load. */
  const sheetOrder=['styles.css','console51.css','console6.css','portal6.css','audit6.css','carelink63.css',
    'console_color_schemes.css','admin_ops6.css','care_review.css','entry_theme.css','console_head7.css','tab_ink.css'];
  const sheet=sheetOrder.map(name=>fs.readFileSync('v6/src/'+name,'utf8')).join('\n');
  /* Match braces rather than stopping at the first newline-brace: a one-line
     print block followed by screen rules would otherwise swallow them and
     report a screen-only declaration as though it printed. */
  const printBodies=[];
  for(let at=sheet.indexOf('@media print');at>=0;at=sheet.indexOf('@media print',at+1)){
    let depth=0,started=false;
    for(let i=at;i<sheet.length;i++){
      if(sheet[i]==='{'){depth++;started=true;}
      else if(sheet[i]==='}'){depth--;if(started&&depth===0){printBodies.push(sheet.slice(at,i+1));break;}}
    }
  }
  const printBlocks=printBodies.join('\n');
  assert.ok(printBlocks.length>0,'the app must ship print rules');
  assert.match(printBlocks,/thead\s*\{[^}]*display:\s*table-header-group/,
    'a table that spans pages must repeat its header on each page');
  assert.match(printBlocks,/tfoot\s*\{[^}]*display:\s*table-footer-group/,
    'a table that spans pages must repeat its footer on each page');
  assert.match(printBlocks,/\btr\s*\{[^}]*break-inside:\s*avoid/,
    'a single row must not be split across a page boundary');
  /* Guard, not a defect fixed here: entry_theme.css already wraps print cells.
     Asserted so that removing it is noticed. */
  assert.match(printBlocks,/\btd\b[^{]*\{[^}]*overflow-wrap/,
    'a long cell value must wrap in print instead of being clipped off the page');
  assert.match(printBlocks,/\.table\b|table\s*\{[^}]*width:\s*100%/,
    'printed tables must claim the page width');
  /* `.tbl th` ships `white-space:nowrap` and `position:sticky` for the screen.
     Only the nowrap is answered nowhere else - audit6.css already resets the
     sticky position for `.tbl` tables - so the nowrap rule is the load-bearing
     one and the sticky rule is a regression guard. Asserting that no print
     block *sets* sticky would pass even if nothing ever reset it, which is why
     the screen rule is located first and its own name is required. */
  assert.match(printBlocks,/\.tbl th[^{}]*\{[^}]*white-space:\s*normal/,
    'a nowrap table header must be allowed to wrap in print instead of being clipped');
  const screenStickyTables=[...sheet.matchAll(/([^{}\n]+)\{[^}]*position:\s*sticky/g)]
    .map(m=>m[1].trim()).filter(sel=>/\b(th|thead)\b/.test(sel));
  assert.ok(screenStickyTables.length>0,'the app is expected to ship a sticky table header');
  for(const selector of screenStickyTables){
    /* The reset may be bundled into a selector list, so allow further selector
       characters before the brace, and `!important` before the closing one. */
    const named=new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'[^{}]*\\{[^}]*position:\\s*static[^}]*\\}');
    assert.match(printBlocks,named,'the sticky table header '+selector+' must be reset in print');
  }
}
const header=JSON.parse(fs.readFileSync('vercel.json')).headers.flatMap(h=>h.headers).find(h=>h.key==='Permissions-Policy').value;
assert.ok(header.includes('camera=(self)')&&header.includes('microphone=(self)'));
assert.ok(fs.readFileSync('src/App.tsx','utf8').includes('allow="camera; microphone;'));
assert.equal(run('MAJOR_DEPARTMENTS.length'),11);
assert.deepEqual(JSON.parse(run('JSON.stringify(MAJOR_DEPARTMENTS.slice(0,8).map(d=>d.name))')),['Administration','Field Care','Hospital','Transport','Media & IT','Homestay','Procurement','Finance']);
console.log('Device / print controls: client hints, compact windows, platform detection, print lifecycle, policy delegation and 11-department structure passed.');
