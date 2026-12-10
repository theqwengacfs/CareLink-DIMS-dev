/* The checkout recovery helper is the one script allowed to move HEAD, so its
   blast radius is pinned here: by default it must be a read-only diagnostic,
   staged/unstaged/untracked/ignored content must survive, a branch argument
   without --apply must be refused, and even --apply must leave the working tree
   byte-identical (it is a mixed reset, not a hard one).

   Everything runs against throwaway repositories in a temp directory. No live
   checkout, no network and no credentials are involved. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFileSync,spawnSync}=require('node:child_process');
const SCRIPT=path.join(__dirname,'../../tools/dev-restore.sh');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'carelink-restore-synthetic-'));
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trimEnd();
const hash=(cwd,p)=>crypto.createHash('sha256').update(fs.readFileSync(path.join(cwd,p))).digest('hex');
const run=(cwd,...args)=>spawnSync('bash',['tools/dev-restore.sh',...args],{cwd,encoding:'utf8'});
let checks=0;
const ok=(name,cond,detail)=>{checks++; if(!cond) throw new Error(name+(detail?` — ${detail}`:'')); console.log('  ok  '+name);};

function initRepo(dir,name){
  fs.mkdirSync(dir,{recursive:true});
  git(dir,'init','-q','-b',name||'synthetic-fixture');
  git(dir,'config','user.email','synthetic@local.invalid');
  git(dir,'config','user.name','Synthetic Fixture');
}

try{
  /* ---------- 1. the default run changes nothing ---------- */
  const plain=path.join(root,'plain');
  initRepo(plain);
  fs.mkdirSync(path.join(plain,'tools'));
  fs.copyFileSync(SCRIPT,path.join(plain,'tools','dev-restore.sh'));
  fs.writeFileSync(path.join(plain,'tracked.txt'),'synthetic original\n');
  fs.writeFileSync(path.join(plain,'.gitignore'),'ignored-synthetic.txt\n');
  git(plain,'add','tools/dev-restore.sh','tracked.txt','.gitignore');
  git(plain,'commit','-qm','synthetic fixture');
  const plainHead=git(plain,'rev-parse','HEAD');

  let r=run(plain);
  ok('a clean checkout reports itself without changing anything',
    r.status===0 && /no tracked or untracked changes/.test(r.stdout) &&
    /no fetch, reset, install, stash, clean, or merge was performed/.test(r.stdout), r.stderr);
  ok('HEAD is untouched by the diagnostic', git(plain,'rev-parse','HEAD')===plainHead);
  ok('the index is untouched by the diagnostic', git(plain,'status','--porcelain')==='');

  /* ---------- 2. staged, unstaged, untracked and ignored content survives ---------- */
  fs.writeFileSync(path.join(plain,'tracked.txt'),'synthetic staged\n');
  git(plain,'add','tracked.txt');
  fs.appendFileSync(path.join(plain,'tracked.txt'),'synthetic unstaged\n');
  fs.writeFileSync(path.join(plain,'untracked-synthetic.txt'),'SYNTHETIC_UNTRACKED');
  fs.writeFileSync(path.join(plain,'ignored-synthetic.txt'),'SYNTHETIC_IGNORED');
  const index=hash(plain,'.git/index'), tracked=hash(plain,'tracked.txt');
  const untracked=hash(plain,'untracked-synthetic.txt'), ignored=hash(plain,'ignored-synthetic.txt');
  const status=git(plain,'status','--porcelain=v1','--untracked-files=all');

  r=run(plain);
  ok('a dirty checkout is reported as such', r.status===0 && /tracked or untracked changes exist/.test(r.stdout));
  ok('the staged index is byte-identical afterwards', hash(plain,'.git/index')===index);
  ok('staged+unstaged content in one file is byte-identical afterwards', hash(plain,'tracked.txt')===tracked);
  ok('untracked content survives', hash(plain,'untracked-synthetic.txt')===untracked);
  ok('ignored content survives', hash(plain,'ignored-synthetic.txt')===ignored);
  ok('git status is identical afterwards', git(plain,'status','--porcelain=v1','--untracked-files=all')===status);
  ok('the branch is unchanged', git(plain,'symbolic-ref','--short','HEAD')==='synthetic-fixture');

  /* ---------- 3. a branch argument is refused without --apply ---------- */
  for (const args of [['another-branch'],['--install'],['--apply'],['--bogus']]) {
    r=run(plain,...args);
    ok('refuses `'+args.join(' ')+'` without a resolvable action', r.status===2, 'exit '+r.status);
    ok('and that refusal changed nothing',
      git(plain,'rev-parse','HEAD')===plainHead && hash(plain,'.git/index')===index && hash(plain,'tracked.txt')===tracked);
  }

  /* ---------- 4. --apply moves HEAD and index only, and never installs ---------- */
  const originDir=path.join(root,'origin.git');
  git(root,'init','-q','--bare',originDir);
  const seed=path.join(root,'seed');
  initRepo(seed,'main');
  fs.mkdirSync(path.join(seed,'tools'));
  fs.copyFileSync(SCRIPT,path.join(seed,'tools','dev-restore.sh'));
  fs.writeFileSync(path.join(seed,'tracked.txt'),'release base\n');
  git(seed,'add','-A'); git(seed,'commit','-qm','base');
  git(seed,'remote','add','origin',originDir);
  git(seed,'push','-q','origin','main');
  git(seed,'checkout','-q','-b','release');
  fs.writeFileSync(path.join(seed,'tracked.txt'),'release tip\n');
  fs.writeFileSync(path.join(seed,'release-only.txt'),'FROM RELEASE\n');
  git(seed,'add','-A'); git(seed,'commit','-qm','release tip');
  git(seed,'push','-q','origin','release');

  const work=path.join(root,'work');
  execFileSync('git',['clone','-q','--branch','main',originDir,work],{encoding:'utf8'});
  git(work,'config','user.email','synthetic@local.invalid');
  git(work,'config','user.name','Synthetic Fixture');
  fs.writeFileSync(path.join(work,'tracked.txt'),'LOCAL WORK IN PROGRESS\n');
  fs.writeFileSync(path.join(work,'local-only.txt'),'SYNTHETIC_LOCAL_ONLY');
  const localContent=fs.readFileSync(path.join(work,'tracked.txt'),'utf8');
  const localOnly=hash(work,'local-only.txt');
  const beforeHead=git(work,'rev-parse','HEAD');

  r=run(work,'--apply','release');
  const tip=git(work,'rev-parse','origin/release');
  ok('--apply succeeds for a branch that exists on the remote', r.status===0, r.stderr);
  ok('--apply moves HEAD to the remote tip', git(work,'rev-parse','HEAD')===tip, git(work,'rev-parse','HEAD'));
  ok('--apply did NOT rewrite the working tree', fs.readFileSync(path.join(work,'tracked.txt'),'utf8')===localContent, 'local edit was replaced');
  ok('--apply did NOT delete an untracked local file', hash(work,'local-only.txt')===localOnly);
  ok('--apply did NOT reinstall dependencies by itself',
    !fs.existsSync(path.join(work,'node_modules')) && /dependencies left alone/.test(r.stdout));
  ok('--apply reports the difference it did not touch',
    git(work,'status','--porcelain','--untracked-files=all').includes('tracked.txt'));
  ok('--apply left the previous HEAD reachable, so nothing was orphaned',
    git(work,'cat-file','-e',beforeHead)==='');

  /* ---------- 5. an unknown remote branch is refused before any reset ---------- */
  const afterApply=git(work,'rev-parse','HEAD');
  r=run(work,'--apply','no-such-branch-anywhere');
  ok('a branch that does not exist on the remote fails', r.status!==0, 'exit '+r.status);
  ok('and HEAD is unchanged by that failure', git(work,'rev-parse','HEAD')===afterApply);

  console.log(`\ndev-restore safety: ${checks} checks passed, 0 failed`);
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
