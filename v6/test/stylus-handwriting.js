/* ============================================================================
   stylus-handwriting.js — the pad records ink, and says honestly what the ink is.

   The Foundation asked for stylus handwriting on a tablet (D19) and, in the same
   set of prompts, said a typed name must never be presented as a verified
   signature. Those two requirements pull in opposite directions, so this suite
   pins both ends:

     * a stylus stroke is stored as points with pressure and time, not as a
       picture, and it is labelled as a stylus stroke;
     * a finger stroke is labelled as a finger stroke, and a mouse stroke as a
       mouse stroke, because "signed" means something different in each case;
     * a typed name is stored as `typed` with no ink at all, and the printed
       caption says so;
     * nothing the pad produces is `verified`. That word belongs to a named
       reviewer, and the module must never write it.
   ============================================================================ */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCtx } = require('./dom');

let passed = 0;
function ok(name, condition, detail) {
  assert.ok(condition, name + (detail === undefined ? '' : ` — ${detail}`));
  passed++;
  console.log(`  ok  ${name}`);
}

const { run } = makeCtx();
run('DB.load();DB.seedDemo();');

/* ---- stroke capture ----------------------------------------------------- */
run(`
  globalThis.__pen = INK.addStroke(INK.empty(),
    [[10,10,0.4],[10.4,10.2,0.5],[11,12,0.6],[14,18,0.7],[20,26,0.8],[28,31,0.6]],
    { kind:'stylus', width:600, height:180, at:'2026-11-26T09:00:00.000Z' });
`);
ok('a stroke is stored as points, not as an image',
  run(`Array.isArray(__pen.strokes) && Array.isArray(__pen.strokes[0]) && typeof __pen.strokes[0][0][0] === 'number'`));
ok('pen pressure is kept with each point',
  run(`__pen.strokes[0].every(p => typeof p[2] === 'number' && p[2] > 0)`));
ok('pen jitter is dropped rather than stored',
  run(`__pen.strokes[0].length < 6 && __pen.strokes[0].length >= 3`), String(run('__pen.strokes[0].length')));
ok('the pad remembers how wide the surface was, so ink keeps its proportions',
  run(`__pen.width === 600 && __pen.height === 180`));
ok('a stroke records when it started and when it ended',
  run(`__pen.startedAt === '2026-11-26T09:00:00.000Z' && __pen.endedAt === '2026-11-26T09:00:00.000Z'`));
ok('adding a stroke never mutates the pad a save might be reading',
  run(`(() => { const before = __pen.strokes.length;
    const next = INK.addStroke(__pen, [[50,50,0.5],[60,60,0.5]], {kind:'stylus'});
    return next !== __pen && __pen.strokes.length === before && next.strokes.length === before + 1; })()`));
ok('an empty stroke is ignored rather than stored as a dot',
  run(`INK.addStroke(INK.empty(), [], {kind:'stylus'}).strokes.length === 0`));

/* ---- honest labelling --------------------------------------------------- */
ok('a stylus-only pad is described as a stylus signature',
  run(`INK.methodOf(__pen) === 'stylus' && /stylus/i.test(INK.describeMethod(__pen))`), run('INK.describeMethod(__pen)'));
run(`globalThis.__finger = INK.addStroke(INK.empty(), [[5,5,0.5],[9,12,0.5],[14,20,0.5]], {kind:'touch', width:600, height:180});`);
ok('a finger stroke is not called a stylus stroke', run(`INK.methodOf(__finger) === 'touch'`));
ok('a finger stroke says so in words', run(`/finger/i.test(INK.describeMethod(__finger))`), run('INK.describeMethod(__finger)'));
run(`globalThis.__mouse = INK.addStroke(INK.empty(), [[5,5,0.5],[9,12,0.5]], {kind:'pointer', width:600, height:180});`);
ok('a mouse stroke is not presented as handwriting', run(`INK.methodOf(__mouse) === 'pointer' && /mouse|trackpad/i.test(INK.describeMethod(__mouse))`));
run(`globalThis.__mixed = INK.addStroke(__pen, [[70,70,0.5],[80,80,0.5]], {kind:'touch', width:600, height:180});`);
ok('a pad touched by both a pen and a finger is labelled as mixed', run(`INK.methodOf(__mixed) === 'mixed'`));
ok('the input type is read from the pointer event, not guessed from the device',
  run(`INK.kindOf({pointerType:'pen'}) === 'stylus' && INK.kindOf({pointerType:'touch'}) === 'touch' && INK.kindOf({pointerType:'mouse'}) === 'pointer'`));

/* ---- what is stored, and what it must never claim ---------------------- */
run(`globalThis.__rec = INK.toRecord(__pen, { by:'Demo - Medical Case Manager', role:'Medical Case Manager',
  purpose:'SOAP encounter', at:'2026-11-26T09:01:00.000Z', device:'iPad + Apple Pencil' });`);
ok('the record carries the method and the person who signed',
  run(`__rec.method === 'stylus' && __rec.capturedBy === 'Demo - Medical Case Manager' && __rec.role === 'Medical Case Manager'`));
ok('the record keeps the ink so a signature can be reprinted', run(`__rec.ink && __rec.ink.strokes.length === __pen.strokes.length`));
ok('nothing the pad produces is ever marked verified', run(`__rec.verification === 'unverified'`));
ok('the module cannot write the word verified anywhere in a record',
  !/verification\s*:\s*'verified'/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'ink.js'), 'utf8')));
ok('the printed caption says it is not independently verified',
  /not independently verified/.test(run('INK.caption(__rec)')), run('INK.caption(__rec)'));
ok('the printed caption names the instrument',
  /stylus/i.test(run('INK.caption(__rec)')));
ok('the caption reports the amount of ink, so a two-point scrawl is visible as one',
  /pen points/.test(run('INK.caption(__rec)')));

run(`globalThis.__typed = INK.typedRecord('J. Ochieng', { by:'Demo - Nurse', role:'Nurse', at:'2026-11-26T09:02:00.000Z' });`);
ok('a typed name is recorded as typed, with no ink at all',
  run(`__typed.method === 'typed' && __typed.ink === null && __typed.points === 0`));
ok('a typed name says plainly that it is not a signature',
  /not a signature/i.test(run('INK.caption(__typed)')), run('INK.caption(__typed)'));
ok('a typed name keeps the name as written rather than pretending to be a mark',
  /J\. Ochieng/.test(run('__typed.purpose')), run('__typed.purpose'));

/* ---- printable without a raster --------------------------------------- */
ok('a signature can be printed as vector paths, so no canvas is needed to print it',
  run(`/^<svg[\\s\\S]*<path d="M/.test(INK.svg(__pen))`));
ok('the printed signature is labelled for a screen reader',
  run(`/role="img"/.test(INK.svg(__pen,{label:'Clinician signature'}))`));
ok('an empty pad prints nothing rather than an empty box', run(`INK.svg(INK.empty()) === ''`));

/* ---- the pad controller ------------------------------------------------- */
ok('the field renders a canvas and a typed-name fallback',
  run(`/ink-canvas/.test(INK_PAD.field('sig-1',{label:'Signature'})) && /Typed/.test(INK_PAD.field('sig-1'))`));
ok('the fallback says a typed name will be stored as typed, not as a signature',
  /not as a signature/i.test(run(`INK_PAD.field('sig-2')`)));
ok('an untouched pad records nothing, so a form can omit the signature entirely',
  run(`INK_PAD.record('never-touched') === null`));
run(`INK_PAD.down('sig-3', {clientX:10, clientY:12, pressure:0.6, pointerType:'pen'}, {width:600,height:180,getBoundingClientRect:()=>({left:0,top:0,width:600,height:180})});
     INK_PAD.move('sig-3', {clientX:14, clientY:18, pressure:0.6, pointerType:'pen'}, {width:600,height:180,getBoundingClientRect:()=>({left:0,top:0,width:600,height:180})});
     INK_PAD.up('sig-3', {clientX:20, clientY:26, pointerType:'pen'}, {width:600,height:180,getBoundingClientRect:()=>({left:0,top:0,width:600,height:180})});`);
ok('a drawn stroke is captured by the controller and stored as a stylus trace',
  run(`INK_PAD.points('sig-3') > 0 && INK_PAD.method('sig-3') === 'stylus'`), run('INK_PAD.method("sig-3")'));
ok('clearing a pad discards the ink rather than hiding it',
  run(`(() => { INK_PAD.reset('sig-3'); return INK_PAD.isEmpty('sig-3') && INK_PAD.record('sig-3') === null; })()`));
ok('points are normalised to the canvas, so a phone and a desktop store comparable ink',
  run(`(() => { const p = INK_PAD.toCanvasSpace({clientX:300, clientY:90, pressure:0.5},
      {width:600, height:180, getBoundingClientRect:()=>({left:0,top:0,width:300,height:90})});
    return p[0] === 600 && p[1] === 180; })()`), run(`JSON.stringify(INK_PAD.toCanvasSpace({clientX:300,clientY:90,pressure:0.5},{width:600,height:180,getBoundingClientRect:()=>({left:0,top:0,width:300,height:90})}))`));

/* Limits must never silently replace the beginning of a signature or save a
   truncated stroke. An incomplete mark is not a recordable signature. */
run(`globalThis.__atLimit=INK.empty();
  for(let i=0;i<220;i++) __atLimit=INK.addStroke(__atLimit,[[i*2,1,0.5]],{kind:'stylus'});
  globalThis.__overLimit=INK.addStroke(__atLimit,[[999,1,0.5]],{kind:'stylus'});
  globalThis.__longStroke=INK.addStroke(__pen,Array.from({length:901},(_,i)=>[i*2,0,0.5]),{kind:'stylus'});`);
ok('at the stroke limit previous strokes are preserved, never shifted out',
  run(`__overLimit.strokes.length===220 && JSON.stringify(__overLimit.strokes)===JSON.stringify(__atLimit.strokes) && !!__overLimit.captureError`));
ok('a long stroke is not stored as a silently truncated mark',
  run(`JSON.stringify(__longStroke.strokes)===JSON.stringify(__pen.strokes) && !!__longStroke.captureError && INK.toRecord(__longStroke)===null && INK.svg(__longStroke)===''`));
run(`INK_PAD.down('sig-over',{clientX:0,clientY:0,pointerType:'pen'},null);
  for(let i=1;i<=900;i++) INK_PAD.move('sig-over',{clientX:i*2,clientY:0,pointerType:'pen'},null);
  INK_PAD.up('sig-over',{clientX:1800,clientY:0,pointerType:'pen'},null);`);
ok('the controller rejects recording an over-limit mark and shows an accessible warning',
  run(`!!INK_PAD.error('sig-over') && INK_PAD.record('sig-over')===null && /aria-live="polite"/.test(INK_PAD.field('sig-over')) && /not fully captured/.test(INK_PAD.field('sig-over'))`));
ok('clear resets an over-limit pad so the user can try again',
  run(`INK_PAD.reset('sig-over'); !INK_PAD.error('sig-over') && INK_PAD.record('sig-over')===null`));

/* Interrupted or competing pointers must not produce a partial signature. */
run(`INK_PAD.down('sig-cancel',{clientX:2,clientY:3,pointerId:7,pointerType:'pen'},null);
  INK_PAD.move('sig-cancel',{clientX:12,clientY:13,pointerId:7},null);
  globalThis.__otherDown=INK_PAD.down('sig-cancel',{clientX:50,clientY:50,pointerId:8,pointerType:'touch'},null);
  globalThis.__otherUp=INK_PAD.up('sig-cancel',{clientX:50,clientY:50,pointerId:8},null);`);
ok('another pointer cannot replace or finish a live stroke', run(`!__otherDown && !__otherUp && INK_PAD.record('sig-cancel')===null && !!INK_PAD.error('sig-cancel')`));
ok('an unrelated pointer cannot cancel the live stroke', run(`!INK_PAD.cancel('sig-cancel',{pointerId:8},null)`));
run(`INK_PAD.cancel('sig-cancel',{pointerId:7},null)`);
ok('cancellation blocks recording and printing until clear', run(`/interrupted/.test(INK_PAD.error('sig-cancel')) && INK_PAD.record('sig-cancel')===null && INK_PAD.svg('sig-cancel')===''`));
ok('clearing an interrupted mark permits a fresh completed stroke', run(`INK_PAD.reset('sig-cancel'); INK_PAD.down('sig-cancel',{clientX:1,clientY:2,pointerId:9,pointerType:'pen'},null); INK_PAD.up('sig-cancel',{clientX:4,clientY:5,pointerId:9},null); !INK_PAD.error('sig-cancel') && INK_PAD.record('sig-cancel').method==='stylus'`));
ok('events without coordinates cannot begin a stroke', run(`!INK_PAD.down('sig-invalid',{pointerId:2},null) && !INK_PAD.error('sig-invalid')`));
run(`INK_PAD.down('sig-invalid',{clientX:1,clientY:1,pointerId:2},null); INK_PAD.up('sig-invalid',{pointerId:2},null)`);
ok('a missing final position is an interruption, not a completed mark', run(`/interrupted/.test(INK_PAD.error('sig-invalid')) && !INK_PAD.record('sig-invalid')`));
const inkEvents = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
ok('pointer cancellation and capture loss use the cancellation path', /pointercancel', cancel/.test(inkEvents) && /lostpointercapture', cancel/.test(inkEvents));

/* ---- wired into a real clinical record -------------------------------- */
const clinical = fs.readFileSync(path.join(__dirname, '..', 'src', 'bmi_clinical6.js'), 'utf8');
ok('the SOAP encounter offers a signature pad', /INK_PAD\.field\('mcm-soap-sign'/.test(clinical));
ok('the saved encounter carries the ink record, not a typed claim',
  /signature: \(typeof INK_PAD!=='undefined'/.test(clinical) && /INK_PAD\.record\('mcm-soap-sign'/.test(clinical));
ok('the pad is optional, so an unsigned encounter still saves',
  !/if\(!signature\)|if \(!signature\)/.test(clinical));
ok('the pen input is a real pointer pipeline, not a text box',
  /pointerdown/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8')) &&
  /touch-action:none/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'care_review.css'), 'utf8')));
ok('the pad is reachable by keyboard focus as well as by pen',
  /tabindex="0"/.test(run(`INK_PAD.field('sig-4')`)) && /focus-visible/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'care_review.css'), 'utf8')));
ok('printing hides the pad controls and keeps the ink',
  /@media print\{[\s\S]{0,200}\.ink-tools/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'care_review.css'), 'utf8')));


/* Bound raw pointer events before thinning; partial ink is never recordable. */
run(`INK_PAD.reset('long-test'); INK_PAD.down('long-test',{clientX:1,clientY:1,pointerId:5,pointerType:'pen'},null);
 for(let i=0;i<5001;i++) INK_PAD.move('long-test',{clientX:2,clientY:2,pointerId:5},null);`);
ok('unbounded raw events invalidate the partial stroke',run(`Boolean(INK_PAD.error('long-test')) && INK_PAD.record('long-test')===null`));

/* Session changes must never transfer or erase another session's mark. */
{
  const c=makeCtx();
  c.run(`AUTH.user={id:'synthetic-a',username:'a'};AUTH.session={token:'session-a'};
    globalThis.__sessionA=AUTH.session;
    INK_PAD.down('owner-pad',{clientX:1,clientY:1,pointerId:1,pointerType:'pen'},null);
    INK_PAD.up('owner-pad',{clientX:10,clientY:12,pointerId:1},null);`);
  // Compare the same capture metadata: record() normally stamps each read.
  const saved=c.run(`JSON.stringify(INK_PAD.record('owner-pad',{at:'2026-01-01T00:00:00.000Z'}))`);
  c.run(`AUTH.user={id:'synthetic-b',username:'b'};AUTH.session={token:'session-b'};`);
  ok('a different account cannot see, record, overwrite or clear another session mark',c.run(`
    INK_PAD.points('owner-pad')===0 && INK_PAD.record('owner-pad')===null && INK_PAD.svg('owner-pad')==='' &&
    /earlier session/.test(INK_PAD.error('owner-pad')) && INK_PAD.reset('owner-pad')===false &&
    INK_PAD.down('owner-pad',{clientX:5,clientY:5,pointerId:2},null)===false`));
  c.run(`AUTH.user={id:'synthetic-a',username:'a'};AUTH.session={token:'new-session-a'};`);
  ok('the same account in a new session cannot reuse earlier ink',c.run(`INK_PAD.record('owner-pad')===null && /earlier session/.test(INK_PAD.error('owner-pad'))`));
  c.run(`AUTH.session=__sessionA;`);
  ok('the original session can still access its unchanged in-memory mark',c.run(`JSON.stringify(INK_PAD.record('owner-pad',{at:'2026-01-01T00:00:00.000Z'}))`)===saved);
  c.run(`INK_PAD.padFor('empty-owner-pad');AUTH.user={id:'synthetic-b',username:'b'};AUTH.session={};`);
  ok('an untouched pad can be used by a later session',c.run(`INK_PAD.down('empty-owner-pad',{clientX:2,clientY:2,pointerId:3},null)`));
  c.run(`globalThis.__sessionB=AUTH.session;AUTH.user={id:'synthetic-a',username:'a'};AUTH.session=__sessionA;`);
  ok('another session cannot finish or erase an in-progress stroke',c.run(`
    !INK_PAD.up('empty-owner-pad',{clientX:12,clientY:12,pointerId:3},null) &&
    !INK_PAD.reset('empty-owner-pad') && /earlier session/.test(INK_PAD.error('empty-owner-pad'))`));
  c.run(`AUTH.user={id:'synthetic-b',username:'b'};AUTH.session=__sessionB;`);
  ok('the original session can finish its preserved in-progress stroke',c.run(`
    INK_PAD.up('empty-owner-pad',{clientX:12,clientY:12,pointerId:3},null) && INK_PAD.points('empty-owner-pad')>0`));
}
console.log(`stylus-handwriting: ${passed} checks passed`);
