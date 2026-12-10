#!/usr/bin/env node
/* Deterministic Git-committed source inventory, not an ownership certificate.
   No working-tree file content, private data or credentials are included. */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const git=(cwd,args,encoding='utf8')=>execFileSync('git',args,{cwd,encoding,maxBuffer:128*1024*1024,stdio:['ignore','pipe','pipe']});
export function sourceProvenance(cwd,{allowDirty=false}={}){
 const root=git(cwd,['rev-parse','--show-toplevel']).trim();
 const commit=git(root,['rev-parse','--verify','HEAD^{commit}']).trim();
 const tree=git(root,['rev-parse','--verify','HEAD^{tree}']).trim();
 // Includes staged, unstaged and non-ignored untracked files. Ignored files
 // are intentionally not read and cannot be certified by this inventory.
 const dirty=git(root,['status','--porcelain=v1','-z','--untracked-files=all'],null).length>0;
 if(dirty&&!allowDirty)throw new Error('Working tree is not clean. No inventory was produced; commit and review first, or use --allow-dirty for a HEAD-only diagnostic.');
 const listing=git(root,['ls-tree','-r','-z','--full-tree',commit],null), files=[];
 for(const entry of listing.toString('utf8').split('\0')){
  if(!entry)continue;const tab=entry.indexOf('\t');if(tab<0)throw new Error('Invalid Git tree entry.');
  const match=/^(\d{6}) (blob|commit) ([0-9a-f]+)$/.exec(entry.slice(0,tab));
  if(!match||match[2]!=='blob')throw new Error('Unsupported tree entry or submodule; inventory was not produced.');
  const path=entry.slice(tab+1);if(!path||path.includes('\ufffd'))throw new Error('A path cannot be represented safely as UTF-8.');
  const content=git(root,['cat-file','blob',match[3]],null);
  files.push({path,mode:match[1],bytes:content.length,sha256:createHash('sha256').update(content).digest('hex')});
 }
 if(git(root,['rev-parse','--verify','HEAD^{commit}']).trim()!==commit ||
    (!allowDirty && git(root,['status','--porcelain=v1','-z','--untracked-files=all'],null).length>0))
  throw new Error('HEAD or the working tree changed during the inventory; no inventory was produced.');
 return {format:'carelink-source-provenance-v1',commit,tree,scope:'Git HEAD tree only',workingTreeDirty:dirty,
  limitations:'Hashes identify bytes in the selected local Git commit. They are not signatures, ownership or licence proof, privacy clearance, or an inventory of ignored/uncommitted files.',files};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const args=process.argv.slice(2);if(args.some(x=>x!=='--allow-dirty')||args.length>1)throw new Error('Usage: node tools/source-provenance.mjs [--allow-dirty]');
  console.log(JSON.stringify(sourceProvenance(process.cwd(),{allowDirty:args.includes('--allow-dirty')}),null,2));
 }catch(err){console.error(String(err.message||err));process.exitCode=1;}
}
