import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {createTeamPreviewServer} from '../experimental/team-preview/server.mjs';
const dir=await mkdtemp(path.join(os.tmpdir(),'carelink-dev-test-'));const stateFile=path.join(dir,'state.json');let server;
async function start(){server=await createTeamPreviewServer({stateFile,seedPatients:12});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return `http://127.0.0.1:${server.address().port}`;}
try{
 let base=await start();const r=await fetch(base+'/');assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/connect-src 'self'/);assert.match(await r.text(),/window.CARELINK_DEVELOPMENT_WORKSPACE = true/);assert.equal((await fetch(base+'/',{method:'HEAD'})).status,200);
 let state=await (await fetch(base+'/api/development/state')).json();assert.equal(state.db.patients.length,12);assert.equal(state.revision,0);state.db.settings.testMarker='saved';
 const save=await fetch(base+'/api/development/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});assert.equal(save.status,200);assert.equal((await save.json()).revision,1);
 const stale=await fetch(base+'/api/development/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});assert.equal(stale.status,409);
 assert.equal((await (await fetch(base+'/api/development/state?since=1')).json()).unchanged,true);
 for(const p of ['/api/health','/api/state','/sw.js','/../package.json'])assert.equal((await fetch(base+p)).status,404);
 await new Promise(resolve=>server.close(resolve));base=await start();state=await (await fetch(base+'/api/development/state')).json();assert.equal(state.revision,1);assert.equal(state.db.settings.testMarker,'saved');
 console.log('Development server: shared save, revision conflict, restart persistence, and no hosted API proxy passed.');
}finally{if(server?.listening)await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
