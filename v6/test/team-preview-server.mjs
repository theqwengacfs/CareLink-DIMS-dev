import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {gzipSync} from 'node:zlib';
import {createTeamPreviewServer} from '../experimental/team-preview/server.mjs';
const dir=await mkdtemp(path.join(os.tmpdir(),'carelink-dev-test-'));const stateFile=path.join(dir,'state.json');let server;
async function start(){server=await createTeamPreviewServer({stateFile,seedPatients:12});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return `http://127.0.0.1:${server.address().port}`;}
const put=(base,obj)=>fetch(base+'/api/development/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});
try{
 let base=await start();const r=await fetch(base+'/');assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/connect-src 'self'/);assert.match(await r.text(),/window.CARELINK_DEVELOPMENT_WORKSPACE = true/);assert.equal((await fetch(base+'/',{method:'HEAD'})).status,200);
 let state=await (await fetch(base+'/api/development/state')).json();assert.equal(state.db.patients.length,12);assert.equal(state.revision,0);assert.equal(state.receipts,undefined);state.db.settings.testMarker='saved';
 const request={...state,requestId:'synthetic-first-save-001'};
 const save=await put(base,request);assert.equal(save.status,200);assert.deepEqual(await save.json(),{revision:1,requestId:request.requestId,duplicate:false});
 // Retrying an exact request after response loss reuses its original outcome.
 const repeat=await put(base,request);assert.equal(repeat.status,200);assert.deepEqual(await repeat.json(),{revision:1,requestId:request.requestId,duplicate:true});
 const compressed=await fetch(base+'/api/development/state',{method:'PUT',headers:{'Content-Type':'application/json','Content-Encoding':'gzip'},body:gzipSync(Buffer.from(JSON.stringify(request)))});
 assert.equal(compressed.status,200);assert.equal((await compressed.json()).duplicate,true);
 const changed=structuredClone(request);changed.db.settings.testMarker='different';const collision=await put(base,changed);assert.equal(collision.status,409);assert.equal((await collision.json()).code,'request_id_conflict');
 const stale=await put(base,{...request,requestId:'synthetic-stale-save-002'});assert.equal(stale.status,409);assert.equal((await stale.json()).code,'revision_conflict');
 const noId=await put(base,state);assert.equal(noId.status,400);
 assert.equal((await (await fetch(base+'/api/development/state?since=1')).json()).unchanged,true);
 for(const p of ['/api/health','/api/state','/sw.js','/../package.json'])assert.equal((await fetch(base+p)).status,404);
 // Two independent requests based on the same revision cannot erase each other.
 const second=await (await fetch(base+'/api/development/state')).json();second.db.settings.concurrent='first';
 const rival=structuredClone(second);rival.db.settings.concurrent='second';
 const [a,b]=await Promise.all([put(base,{...second,requestId:'synthetic-race-save-003'}),put(base,{...rival,requestId:'synthetic-race-save-004'})]);
 assert.deepEqual([a.status,b.status].sort(),[200,409]);const winning=a.status===200?'first':'second';
 assert.equal((await (await fetch(base+'/api/development/state')).json()).db.settings.concurrent,winning);
 // Identical concurrent requests share one receipt and one revision.
 const current=await (await fetch(base+'/api/development/state')).json();current.db.settings.identical='one';
 const same={...current,requestId:'synthetic-same-save-005'};
 const results=await Promise.all([put(base,same),put(base,same)]);assert.deepEqual(results.map(x=>x.status),[200,200]);
 const replies=await Promise.all(results.map(x=>x.json()));assert.deepEqual(replies.map(x=>x.duplicate).sort(),[false,true]);assert.equal(replies[0].revision,replies[1].revision);
 const finalRevision=replies[0].revision;
 // Original receipts remain usable even after subsequent writes and restart.
 assert.equal((await (await put(base,request)).json()).revision,1);
 await new Promise(resolve=>server.close(resolve));base=await start();state=await (await fetch(base+'/api/development/state')).json();assert.equal(state.revision,finalRevision);assert.equal(state.db.settings.testMarker,'saved');
 const restart=await put(base,request);assert.equal(restart.status,200);assert.equal((await restart.json()).duplicate,true);
 await new Promise(resolve=>server.close(resolve));
 const persisted=JSON.parse(await readFile(stateFile,'utf8'));
 while(persisted.receipts.length<10000)persisted.receipts.push({id:'synthetic-capacity-'+persisted.receipts.length,digest:'a'.repeat(64),revision:1});
 const full=JSON.stringify(persisted);await writeFile(stateFile,full);base=await start();
 assert.equal((await put(base,request)).status,200,'an exact receipt remains usable at capacity');
 const blocked=await put(base,{revision:state.revision,db:state.db,requestId:'synthetic-capacity-blocked'});assert.equal(blocked.status,503);assert.equal((await blocked.json()).code,'receipt_capacity');
 await new Promise(resolve=>server.close(resolve));assert.equal(await readFile(stateFile,'utf8'),full,'capacity must preserve all receipts');
 persisted.receipts.push({...persisted.receipts[0]});
 const corrupt=JSON.stringify(persisted);await writeFile(stateFile,corrupt);await assert.rejects(()=>createTeamPreviewServer({stateFile}),/Invalid development save receipts/);
 assert.equal(await readFile(stateFile,'utf8'),corrupt,'invalid receipts must not be reset or overwritten');
 console.log('Development server: exact save receipts, collisions, concurrent saves, restart persistence and non-destructive corruption checks passed.');
}finally{if(server?.listening)await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
