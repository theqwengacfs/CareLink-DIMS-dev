/* A sandbox restore helper must never change branch, index or worktree. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFileSync,spawnSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'carelink-restore-synthetic-'));
const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trimEnd();
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,p))).digest('hex');
const run=(...args)=>spawnSync('bash',['tools/dev-restore.sh',...args],{cwd:dir,encoding:'utf8'});
try{
 fs.mkdirSync(path.join(dir,'tools'));
 fs.copyFileSync(path.join(__dirname,'../../tools/dev-restore.sh'),path.join(dir,'tools/dev-restore.sh'));
 fs.writeFileSync(path.join(dir,'tracked.txt'),'synthetic original\n');
 fs.writeFileSync(path.join(dir,'.gitignore'),'ignored-synthetic.txt\n');
 git('init','-q','-b','synthetic-fixture');
 git('config','user.email','synthetic@local.invalid');git('config','user.name','Synthetic Fixture');
 git('add','tools/dev-restore.sh','tracked.txt','.gitignore');git('commit','-qm','synthetic fixture');
 const originalHead=git('rev-parse','HEAD');
 let r=run();assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/no tracked or untracked changes/);
 assert.match(r.stdout,/no fetch, reset, install, stash, clean, or merge was performed/i);
 assert.equal(git('rev-parse','HEAD'),originalHead);assert.equal(git('status','--porcelain'),'');
 // Staged and unstaged content of the same file, an untracked collision, and
 // an ignored file are all outside the script's authority to overwrite.
 fs.writeFileSync(path.join(dir,'tracked.txt'),'synthetic staged\n');git('add','tracked.txt');
 fs.appendFileSync(path.join(dir,'tracked.txt'),'synthetic unstaged\n');
 fs.writeFileSync(path.join(dir,'untracked-synthetic.txt'),'SYNTHETIC_UNTRACKED');
 fs.writeFileSync(path.join(dir,'ignored-synthetic.txt'),'SYNTHETIC_IGNORED');
 const index=hash('.git/index'), tracked=hash('tracked.txt'), untracked=hash('untracked-synthetic.txt'), ignored=hash('ignored-synthetic.txt');
 const status=git('status','--porcelain=v1','--untracked-files=all');
 r=run();assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/tracked or untracked changes exist/i);
 assert.equal(git('rev-parse','HEAD'),originalHead);assert.equal(git('symbolic-ref','--short','HEAD'),'synthetic-fixture');
 assert.equal(git('status','--porcelain=v1','--untracked-files=all'),status);
 assert.equal(hash('.git/index'),index);assert.equal(hash('tracked.txt'),tracked);
 assert.equal(hash('untracked-synthetic.txt'),untracked);assert.equal(hash('ignored-synthetic.txt'),ignored);
 r=run('another-branch');assert.equal(r.status,2);assert.match(r.stderr,/accepts no branch/i);
 assert.equal(git('rev-parse','HEAD'),originalHead);assert.equal(hash('.git/index'),index);
 assert.equal(hash('tracked.txt'),tracked);assert.equal(hash('untracked-synthetic.txt'),untracked);assert.equal(hash('ignored-synthetic.txt'),ignored);
 console.log('Restore diagnostic: clean and mixed staged/unstaged/untracked/ignored data remain untouched; branch arguments are refused.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
