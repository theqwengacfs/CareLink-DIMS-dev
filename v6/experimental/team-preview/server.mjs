/* Local development workspace. It has its own file and never proxies to a hosted API. */
import http from 'node:http';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {gzip,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
const gzipAsync=promisify(gzip);
import {pathToFileURL} from 'node:url';
const root=new URL('../../../',import.meta.url);
const bundle=new URL('public/carelink-v6.html',root);
const defaultFile=new URL('v6/data/development-workspace.json',root);
function initialData(patients=4444){
 const ctx=vm.createContext({console,localStorage:{getItem(){return null},setItem(){},removeItem(){}},window:{},setTimeout(){},setInterval(){},Date,Math,JSON});
 for(const name of ['data.js','data6.js','inventory_data.js','core.js']) vm.runInContext(readFileSync(new URL('v6/src/'+name,root),'utf8'),ctx,{filename:name,timeout:30000});
 vm.runInContext(`DB.db=DB.blank();seedSyntheticDataset(DB.db,new Date('2026-11-22T00:00:00.000Z'),{patients:${patients},seed:20261022,mustChange:false});DB.db.settings.onboarding={complete:true,step:9};`,ctx,{timeout:120000});
 return vm.runInContext('DB.db',ctx);
}
export async function createTeamPreviewServer({stateFile=process.env.CARELINK_DEVELOPMENT_STATE||defaultFile,seedPatients=4444}={}){
 stateFile=stateFile instanceof URL?stateFile.pathname:path.resolve(stateFile);
 await mkdir(path.dirname(stateFile),{recursive:true});
 let state;
 try{
  state=JSON.parse(await readFile(stateFile,'utf8'));
  if(!Number.isSafeInteger(state.revision)||state.revision<0||!state.db?.meta)throw Error('Invalid development workspace');
  if(state.receipts===undefined)state.receipts=[]; // older development files
  if(!Array.isArray(state.receipts))throw Error('Invalid development save receipts');
  const seen=new Set();
  for(const r of state.receipts){
   if(!r || typeof r!=='object' || !/^[A-Za-z0-9_-]{12,100}$/.test(r.id||'') || seen.has(r.id) ||
      !/^[a-f0-9]{64}$/.test(r.digest||'') || !Number.isSafeInteger(r.revision) || r.revision<1 || r.revision>state.revision)
    throw Error('Invalid development save receipts');
   seen.add(r.id);
  }
 }
 catch(e){if(e.code!=='ENOENT')throw e;state={revision:0,db:initialData(seedPatients),receipts:[]};await writeFile(stateFile,JSON.stringify(state),{flag:'wx',mode:0o600});}
 let writes=Promise.resolve(), compressedRevision=-1, compressedState=null;
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"};
 const json=(res,status,obj)=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://development.local');
  if(url.pathname==='/api/development/state'&&req.method==='GET'){
   if(url.searchParams.get('since')===String(state.revision))return json(res,200,{revision:state.revision,unchanged:true});
   if(/\bgzip\b/i.test(req.headers['accept-encoding']||'')){
    const revision=state.revision;
    let compressed=compressedRevision===revision?compressedState:null;
    if(!compressed){
     const body=Buffer.from(JSON.stringify({revision,db:state.db}));compressed=await gzipAsync(body,{level:1});
     if(state.revision===revision){compressedState=compressed;compressedRevision=revision;}
    }
    res.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8','Content-Encoding':'gzip'});return res.end(compressed);
   }
   return json(res,200,{revision:state.revision,db:state.db});
  }
  if(url.pathname==='/api/development/state'&&req.method==='PUT'){
   let chunks=[],size=0;
   try{
    for await(const chunk of req){size+=chunk.length;if(size>256*1024*1024)throw Error('Workspace too large');chunks.push(chunk);}
    let bytes=Buffer.concat(chunks);
    if(req.headers['content-encoding']==='gzip')bytes=gunzipSync(bytes,{maxOutputLength:256*1024*1024});
    else if(req.headers['content-encoding'])return json(res,415,{error:'Unsupported encoding'});
    const incoming=JSON.parse(bytes.toString('utf8'));
    if(!Number.isSafeInteger(incoming.revision)||incoming.revision<0||!incoming.db?.meta||!Array.isArray(incoming.db.patients) ||
       typeof incoming.requestId!=='string'||!/^[A-Za-z0-9_-]{12,100}$/.test(incoming.requestId))return json(res,400,{error:'Invalid workspace or save identifier'});
    const digest=createHash('sha256').update(JSON.stringify([incoming.revision,incoming.db])).digest('hex');
    const operation=writes.then(async()=>{
     const receipt=state.receipts.find(r=>r.id===incoming.requestId);
     if(receipt){
      if(receipt.digest!==digest)return {status:409,body:{code:'request_id_conflict',error:'Save identifier was used for different work.'}};
      return {status:200,body:{revision:receipt.revision,requestId:receipt.id,duplicate:true}};
     }
     if(incoming.revision!==state.revision)return {status:409,body:{code:'revision_conflict',error:'Another browser saved a newer version.',revision:state.revision}};
     if(state.receipts.length>=10000 || state.revision>=Number.MAX_SAFE_INTEGER)
      return {status:503,body:{code:'receipt_capacity',error:'Development save receipts need review; no changes saved.'}};
     const receiptEntry={id:incoming.requestId,digest,revision:state.revision+1};
     const next={revision:receiptEntry.revision,db:incoming.db,receipts:[...state.receipts,receiptEntry]};const temp=stateFile+'.tmp';
     await writeFile(temp,JSON.stringify(next),{mode:0o600});await rename(temp,stateFile);state=next;compressedRevision=-1;compressedState=null;
     return {status:200,body:{revision:state.revision,requestId:incoming.requestId,duplicate:false}};
    });
    writes=operation.catch(()=>{});const result=await operation;return json(res,result.status,result.body);
   }catch(e){return json(res,500,{error:'Could not save development workspace.'});}
  }
  if(!['GET','HEAD'].includes(req.method)||!['/','/index.html'].includes(req.url)){res.writeHead(404,headers);return res.end('Not found');}
  try{
   const html=await readFile(bundle,'utf8');if(!html.includes('const DEVELOPMENT_WORKSPACE ='))throw Error('Build the current application');
   const page=html.replace('<head>','<head><script>window.CARELINK_DEVELOPMENT_WORKSPACE = true;</script>');
   res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'});res.end(req.method==='HEAD'?undefined:page);
  }catch(e){res.writeHead(500,headers);res.end('Development workspace unavailable; rebuild the application.');}
 });
 return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.env.PORT||4175);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 const server=await createTeamPreviewServer();server.listen(port,'0.0.0.0',()=>console.log(`CareLink development workspace on ${port}. Local workspace file; no hosted API.`));
}
