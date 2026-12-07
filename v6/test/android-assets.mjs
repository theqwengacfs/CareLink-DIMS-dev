/* Synthetic checks for generated Android asset parity, not device testing. */
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {verifyAndroidAssets} from '../../tools/check-android-assets.mjs';
const root=await mkdtemp(path.join(os.tmpdir(),'carelink-android-assets-test-'));
const publicDir=path.join(root,'public'),assetRoot=path.join(root,'android/app/src/main/assets'),assets=path.join(assetRoot,'public');
try{
 await mkdir(publicDir,{recursive:true});await mkdir(assets,{recursive:true});await mkdir(path.join(root,'v6'),{recursive:true});
 for(const [name,data] of Object.entries({'index.html':'Synthetic entry','carelink-v6.html':'Synthetic application','manifest.webmanifest':'{}','sw.js':'Synthetic worker'})){
  await writeFile(path.join(publicDir,name),data);await writeFile(path.join(assets,name),data);
 }
 await writeFile(path.join(root,'v6/LOMAMO-CareLink-DIMS-v6.0.html'),'Synthetic application');
 await writeFile(path.join(assetRoot,'capacitor.config.json'),JSON.stringify({appId:'com.lomamofoundation.org',webDir:'public'}));
 await writeFile(path.join(assets,'cordova.js'),'Synthetic generated bridge');
 assert.equal((await verifyAndroidAssets(root)).files,4);
 await writeFile(path.join(assets,'carelink-v6.html'),'stale');await assert.rejects(verifyAndroidAssets(root),/out of date/);
 await writeFile(path.join(assets,'carelink-v6.html'),'Synthetic application');await rm(path.join(assets,'sw.js'));await assert.rejects(verifyAndroidAssets(root),/missing/);
 await writeFile(path.join(assets,'sw.js'),'Synthetic worker');await writeFile(path.join(assets,'old-file.js'),'stale');await assert.rejects(verifyAndroidAssets(root),/Unexpected Android asset/);
 await rm(path.join(assets,'old-file.js'));
 // Windows may require administrator/developer privileges for symlinks.
 if(process.platform!=='win32'){await symlink(path.join(publicDir,'sw.js'),path.join(assets,'linked-worker.js'));await assert.rejects(verifyAndroidAssets(root),/Symbolic link/);await rm(path.join(assets,'linked-worker.js'));}
 await writeFile(path.join(assetRoot,'capacitor.config.json'),JSON.stringify({appId:'com.lomamofoundation.org',webDir:'public',server:{url:'https://example.invalid'}}));await assert.rejects(verifyAndroidAssets(root),/configuration/);
 await writeFile(path.join(assetRoot,'capacitor.config.json'),JSON.stringify({appId:'com.lomamofoundation.org',webDir:'public'}));await writeFile(path.join(root,'v6/LOMAMO-CareLink-DIMS-v6.0.html'),'older application');await assert.rejects(verifyAndroidAssets(root),/bundles differ/);
 console.log('Android assets: synthetic parity, missing, stale, unexpected and configuration checks passed.'+(process.platform==='win32'?' Symlink check skipped on Windows.':' Symlink check passed.'));
}finally{await rm(root,{recursive:true,force:true});}
