/* Static fictional exercise only: no APIs, cookies, persistence or upstream proxy. */
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const files=new Map([['/',['index.html','text/html; charset=utf-8']],['/app.mjs',['app.mjs','text/javascript; charset=utf-8']],['/rules.mjs',['rules.mjs','text/javascript; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']]]);
export function createRulesLabServer(){
 return http.createServer(async(req,res)=>{
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; img-src 'none'; base-uri 'none'; form-action 'none'"};
  const file=files.get(req.url);if(req.method!=='GET'||!file){res.writeHead(404,headers);return res.end('Not found');}
  try{const body=await readFile(new URL(file[0],import.meta.url));res.writeHead(200,{...headers,'Content-Type':file[1]});res.end(body);}catch{res.writeHead(500,headers);res.end('Unavailable');}
 });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.env.PORT||4174);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 createRulesLabServer().listen(port,'0.0.0.0',()=>console.log(`Synthetic rules lab listening on port ${port}. No live data or backend.`));
}
