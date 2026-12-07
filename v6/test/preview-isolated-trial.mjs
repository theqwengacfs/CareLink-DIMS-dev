/* A deliberately isolated synthetic trial remains usable in a Vercel preview.
   The fixture only answers mock provider calls and contains no real accounts. */
import assert from 'node:assert/strict';
process.env.VERCEL_ENV='preview';
process.env.CARELINK_TRIAL_MODE='isolated-v1';
process.env.CARELINK_TRIAL_HOST='trial.example.test';
process.env.CARELINK_TRIAL_SETUP_SECRET='fixture-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
process.env.CARELINK_TRIAL_KV_REST_API_URL='https://isolated-preview.test';
process.env.CARELINK_TRIAL_KV_REST_API_TOKEN='synthetic-only';
let calls=0;
globalThis.fetch=async(input,init={})=>{
 const url=new URL(String(input));assert.equal(url.origin,'https://isolated-preview.test');
 const [op,...args]=JSON.parse(init.body||'[]');calls++;
 let result;
 if(op==='EXISTS'){assert.equal(args[0],'carelink_cloud_v66');result=0;}
 else if(op==='GET'){assert.equal(args[0],'carelink_trial_cloud_v1');result=null;}
 else if(op==='EVAL'){assert.equal(args[2],'carelink_trial_cloud_v1');result=['missing',null];}
 else throw new Error('Unexpected synthetic provider command: '+op);
 return {ok:true,status:200,json:async()=>({result})};
};
const {default:handler}=await import('../../api/index.js?synthetic-preview-trial');
let status=0,raw='';
await handler({url:'/api/health',method:'GET',headers:{host:'trial.example.test'}},
 {set statusCode(v){status=v},get statusCode(){return status},setHeader(){},end(v){raw=v||''}});
assert.equal(status,200,raw);assert.equal(JSON.parse(raw).trialMode,true);assert.ok(calls>0);
console.log('Preview isolated-trial path: mock separate-store health remains available.');
