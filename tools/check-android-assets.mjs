/* Verify the existing Capacitor Android project's generated web assets.
   This does not launch Android, authenticate, contact a host or inspect data. */
import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

async function files(root,relative=''){
 const result=[];
 for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})){
  const name=path.join(relative,entry.name);
  if(entry.isSymbolicLink())throw Error(`Symbolic link is not supported in generated assets: ${name}`);
  if(entry.isDirectory())result.push(...await files(root,name));
  else if(entry.isFile())result.push(name);
  else throw Error(`Unexpected asset entry: ${name}`);
 }
 return result.sort();
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function verifyAndroidAssets(root){
 const source=path.join(root,'public'),target=path.join(root,'android/app/src/main/assets/public');
 const sourceFiles=await files(source),targetFiles=await files(target),expected=new Set(sourceFiles);
 for(const name of ['index.html','carelink-v6.html','manifest.webmanifest','sw.js'])
  if(!expected.has(name))throw Error(`Required web asset missing: ${name}`);
 for(const name of sourceFiles){
  if(!targetFiles.includes(name))throw Error(`Android asset missing: ${name}`);
  if(hash(await readFile(path.join(source,name)))!==hash(await readFile(path.join(target,name))))throw Error(`Android asset is out of date: ${name}`);
 }
 // Capacitor generates these two bridge files in the copied asset directory.
 const extra=targetFiles.filter(name=>!expected.has(name)&&!['cordova.js','cordova_plugins.js'].includes(name));
 if(extra.length)throw Error(`Unexpected Android asset requires review: ${extra[0]}`);
 const config=JSON.parse(await readFile(path.join(root,'android/app/src/main/assets/capacitor.config.json'),'utf8'));
 if(config.appId!=='com.lomamofoundation.org'||config.webDir!=='public'||config.server?.url)
  throw Error('Generated Android configuration differs from the expected bundled application.');
 const canonical=await readFile(path.join(root,'v6/LOMAMO-CareLink-DIMS-v6.0.html'));
 const html=await readFile(path.join(source,'carelink-v6.html'));
 if(hash(canonical)!==hash(html))throw Error('Public and v6 application bundles differ.');
 return {files:sourceFiles.length,bundleHash:hash(html)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
  const result=await verifyAndroidAssets(root);
  console.log(`Android assets match ${result.files} public files; application SHA-256 ${result.bundleHash}.`);
  console.log('Static check only: this does not establish a working Android build, sign-in, offline access or device security.');
 }catch(error){console.error(`Android asset check failed: ${error.message}`);process.exitCode=1;}
}
