/* Public route tests use synthetic records only. No patient-derived count or
   unreviewed static number may leak while publication governance is paused. */
const assert=require('node:assert/strict');
const {makeKv,installKvFetch,makeBrowser,loadHandler}=require('./api-host-harness.cjs');
const {makeCtx}=require('./dom');
process.env.KV_REST_API_URL='https://kv-carelink.test';
process.env.KV_REST_API_TOKEN='statistics-test-token';
delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN;
(async()=>{
 const kv=makeKv();installKvFetch(kv);const br=makeBrowser(await loadHandler());
 const check=async()=>{
  const response=await br.fetch('/api/public/statistics');assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.source,'withheld');assert.equal(body.registerSize,null);
  assert.equal(Object.keys(body.figures).length,6);
  for(const f of Object.values(body.figures)){assert.equal(f.value,null);assert.equal(f.publishable,false);}
  assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC-PRIVATE/);
 };
 await check();
 const seed={meta:{schema:6},settings:{onboarded:true,publicStatistics:{activeCaseload:{reviewedBy:'synthetic-admin'}}},users:[],patients:Array.from({length:9},(_,i)=>({id:`SYNTHETIC-PRIVATE-${i}`,name:'Synthetic private patient',status:'active',countyId:'kisumu'})),visits:[]};
 const setup=await br.fetch('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({admin:{username:'chief.admin',password:'Kx9!vQ2#mTz7Lp'},db:seed})});
 assert.equal(setup.status,200);await check();
 const {run}=makeCtx();run('DB.load();DB.seedDemo();');
 const html=run("renderPublicPortal({})");
 assert.match(html,/Programme statistics unavailable/);
 assert.doesNotMatch(html,/2,012|29,010|3,722|Cumulative verified programme reach/);
 console.log('public-statistics: anonymous raw counts and unverified static figures withheld; synthetic data retained');
})().catch(e=>{console.error(e);process.exit(1)});
