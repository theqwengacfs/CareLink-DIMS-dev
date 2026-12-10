/* A disposable Git repository with synthetic files only. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {sourceProvenance} from '../../tools/source-provenance.mjs';
const dir=mkdtempSync(join(tmpdir(),'carelink-provenance-test-'));
const git=(...args)=>execFileSync('git',args,{cwd:dir,stdio:'pipe'});
try{
 git('init','-q');mkdirSync(join(dir,'nested'));writeFileSync(join(dir,'nested','synthetic.txt'),'Synthetic source\n');
 writeFileSync(join(dir,'.gitignore'),'ignored.secret\n');symlinkSync('nested/synthetic.txt',join(dir,'synthetic-link'));
 git('add','.');git('-c','user.name=Synthetic Test','-c','user.email=synthetic@example.invalid','commit','-qm','Synthetic fixture');
 const first=sourceProvenance(dir), second=sourceProvenance(dir);assert.deepEqual(first,second);assert.equal(first.workingTreeDirty,false);
 const row=first.files.find(f=>f.path==='nested/synthetic.txt');assert.equal(row.sha256,createHash('sha256').update('Synthetic source\n').digest('hex'));assert.equal(row.bytes,17);
 assert.equal(first.files.find(f=>f.path==='synthetic-link').mode,'120000');assert.match(first.limitations,/not signatures, ownership or licence proof/);
 writeFileSync(join(dir,'ignored.secret'),'not included');assert.deepEqual(sourceProvenance(dir),first);
 writeFileSync(join(dir,'nested','synthetic.txt'),'Synthetic uncommitted edit\n');assert.throws(()=>sourceProvenance(dir),/not clean/);
 const diagnostic=sourceProvenance(dir,{allowDirty:true});assert.equal(diagnostic.workingTreeDirty,true);assert.deepEqual(diagnostic.files,first.files);
 git('add','nested/synthetic.txt');assert.throws(()=>sourceProvenance(dir),/not clean/);git('reset','-q','--hard','HEAD');
 writeFileSync(join(dir,'untracked.txt'),'untracked');assert.throws(()=>sourceProvenance(dir),/not clean/);rmSync(join(dir,'untracked.txt'));
 writeFileSync(join(dir,'nested','synthetic.txt'),'Synthetic new commit\n');git('add','nested/synthetic.txt');git('-c','user.name=Synthetic Test','-c','user.email=synthetic@example.invalid','commit','-qm','Second synthetic fixture');
 const next=sourceProvenance(dir);assert.notEqual(next.commit,first.commit);assert.notEqual(next.tree,first.tree);assert.notEqual(next.files.find(f=>f.path===row.path).sha256,row.sha256);
 git('update-index','--add','--cacheinfo',`160000,${next.commit},synthetic-submodule`);
 git('-c','user.name=Synthetic Test','-c','user.email=synthetic@example.invalid','commit','-qm','Synthetic gitlink');
 assert.throws(()=>sourceProvenance(dir,{allowDirty:true}),/Unsupported tree entry or submodule/);
 console.log('Source provenance: synthetic committed bytes, symlink mode, dirty-tree refusal, HEAD-only diagnostic and unsupported gitlink passed.');
}finally{rmSync(dir,{recursive:true,force:true});}
