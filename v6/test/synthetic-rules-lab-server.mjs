/* Local-only static transport check; no hosted or patient data involved. */
import assert from 'node:assert/strict';
import {createRulesLabServer} from '../experimental/rules-lab/server.mjs';
const server=createRulesLabServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'0.0.0.0',resolve);});
try{
 const url=`http://127.0.0.1:${server.address().port}`;
 for(const path of ['/','/app.mjs','/rules.mjs','/style.css']){
  const r=await fetch(url+path);assert.equal(r.status,200,path);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/connect-src 'none'/);
 }
 for(const path of ['/api/state','/index.html','/?query=any','/unknown'])assert.equal((await fetch(url+path)).status,404,path);
 for(const method of ['POST','PUT','DELETE'])assert.equal((await fetch(url+'/',{method,body:'synthetic-only'})).status,404,method);
 console.log('Synthetic rules lab server: fixed assets only; write methods and other paths refused.');
}finally{await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
