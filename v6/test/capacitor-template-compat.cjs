/* Capacitor 8.6.3's trusted bundled templates: verify extraction through its
   own helper after overriding tar. Temporary test output never touches android/. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {extractTemplate}=require('@capacitor/cli/dist/util/template');
const root=path.dirname(require.resolve('@capacitor/cli/package.json'));
const expected={
 'android-template.tar.gz':'e1779009f7a3ed191ab1151beb24aad8a40831f81b0199b585834aed8eb5bfa5',
 'capacitor-cordova-android-plugins.tar.gz':'5bba90a03498ff731c34091eed20c020b82695f4bb240ecc72c5d40187aff77c',
 'capacitor-cordova-ios-plugins.tar.gz':'cc4e6a687761e8b4cfc262cd6d53ce50674ce1cc029045df6c233fdced009dc4',
 'ios-pods-template.tar.gz':'3bb8fe36fe460a0141b2547c85d6ffc725c8517de4647bc55fde4d7f2a85da87',
 'ios-spm-template.tar.gz':'6a0cceb9e921e36a1c4855141639e791844fc36df3bc5d8b5de2623972de396a'
};
(async()=>{
 assert.equal(require('@capacitor/cli/package.json').version,'8.6.3','review baseline on a Capacitor upgrade');
 for(const [name,digest] of Object.entries(expected)){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'carelink-cap-compat-'));
  try{
   await extractTemplate(path.join(root,'assets',name),dir);
   const hash=crypto.createHash('sha256');
   function walk(rel){
    for(const n of fs.readdirSync(path.join(dir,rel)).sort()){
     const p=path.join(rel,n),abs=path.join(dir,p),s=fs.lstatSync(abs);
     hash.update(p.split(path.sep).join('/')+'\0');
     if(s.isDirectory()){hash.update('D\0');walk(p);}
     else if(s.isFile()){hash.update('F\0');hash.update(crypto.createHash('sha256').update(fs.readFileSync(abs)).digest());}
     else if(s.isSymbolicLink())hash.update('L\0'+fs.readlinkSync(abs));
     else throw Error('Unexpected template entry');
    }
   }
   walk('');assert.equal(hash.digest('hex'),digest,`${name} must match the reviewed tar 7 extraction`);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
 }
 console.log('Capacitor template extraction matches the pre-override baseline for five bundled templates.');
})().catch(e=>{console.error(e);process.exitCode=1});
