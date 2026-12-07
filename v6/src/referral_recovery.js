/* Referral retry journal. Only an account key, random request ID, command and
   salted payload fingerprint are persisted: never patient details or tokens.
   A lost payload must be re-entered exactly after reload. The referral protocol
   is not a general encrypted outbox. The independent team workflow uses only
   the browserStore helper, with its own database and marker format. */
const REFERRAL_RECOVERY = (()=>{
  function browserStore(databaseName='carelink-referral-recovery-v1'){
    const open=()=>new Promise((resolve,reject)=>{
      if(!globalThis.indexedDB)return reject(Error('Persistent browser storage is unavailable.'));
      const req=globalThis.indexedDB.open(databaseName,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('pending',{keyPath:'account'});
      req.onerror=()=>reject(req.error||Error('Unable to open recovery storage.'));
      req.onblocked=()=>reject(Error('Recovery storage is blocked by another page.'));
      req.onsuccess=()=>resolve(req.result);
    });
    async function transact(mode,fn){
      const db=await open();
      return new Promise((resolve,reject)=>{
        let result;const tx=db.transaction('pending',mode),store=tx.objectStore('pending');
        tx.oncomplete=()=>{db.close();resolve(result);};
        tx.onerror=()=>{db.close();reject(tx.error||Error('Recovery storage failed.'));};
        tx.onabort=()=>{db.close();reject(tx.error||Error('Recovery storage was interrupted.'));};
        try{fn(store,v=>{result=v;});}catch(e){tx.abort();reject(e);}
      });
    }
    return {
      get:account=>transact('readonly',(s,done)=>{const r=s.get(account);r.onsuccess=()=>done(r.result||null);}),
      add:row=>transact('readwrite',(s,done)=>{const r=s.add(row);r.onsuccess=()=>done(true);}),
      remove:row=>transact('readwrite',(s,done)=>{const r=s.get(row.account);r.onsuccess=()=>{if(r.result?.requestId===row.requestId){s.delete(row.account);done(true);}else done(false);};})
    };
  }
  const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  function create({store,crypto,account,sameSession,post,receipt,cancel}){
    async function fingerprint(id,command,payload){
      if(!crypto?.subtle || typeof TextEncoder!=='function')throw Error('Secure recovery is unavailable.');
      const bytes=new TextEncoder().encode(JSON.stringify([id,command,payload]));
      return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
    }
    async function pending(){return store.get(account);}
    async function send(command,payload){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const snapshot=JSON.parse(JSON.stringify(payload));
      let row=await pending();
      if(!row){
        if(!crypto || typeof crypto.getRandomValues!=='function')throw Error('Secure recovery is unavailable.');
        const requestId=hex(crypto.getRandomValues(new Uint8Array(24)));
        row={account,requestId,command,fingerprint:await fingerprint(requestId,command,snapshot)};
        if(!sameSession())return {ok:false,code:'session_changed'};
        // IndexedDB add, not put: competing tabs cannot overwrite a pending ID.
        try{await store.add(row);}catch(_e){row=await pending();if(!row)throw Error('The recovery marker could not be saved; nothing was sent.');}
      }
      if(row.command!==command||row.fingerprint!==await fingerprint(row.requestId,command,snapshot))return {ok:false,code:'different_action'};
      if(!sameSession())return {ok:false,code:'session_changed'};
      let response;try{response=await post({command,payload:snapshot,requestId:row.requestId});}catch(_e){return {ok:false,code:'unconfirmed'};}
      if(!sameSession())return {ok:false,code:'session_changed'};
      const b=response?.body;
      const ack=response?.ok && b?.ok===true && ((b.duplicate===true&&b.refreshRequired===true)||((b.duplicate===undefined||b.duplicate===false)&&typeof b.id==='string'&&b.id.length>0&&Number.isSafeInteger(b.rev)&&b.rev>0));
      if(!ack)return {ok:false,code:'unconfirmed'};
      await store.remove(row);
      return {ok:true,duplicate:b.duplicate===true};
    }
    async function check(){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const row=await pending();if(!row)return {ok:true,found:false,pending:false};
      let response;try{response=await receipt(row.requestId);}catch(_e){return {ok:false,code:'unconfirmed'};}
      if(!sameSession())return {ok:false,code:'session_changed'};
      const b=response?.body;
      if(!response?.ok||b?.ok!==true||typeof b.found!=='boolean')return {ok:false,code:'unconfirmed'};
      if(!b.found)return {ok:true,found:false,pending:true};
      if(b.requestId!==row.requestId||![row.command,'referral.cancelled'].includes(b.command))return {ok:false,code:'receipt_mismatch'};
      await store.remove(row);
      return {ok:true,found:true,pending:false,cancelled:b.command==='referral.cancelled'};
    }
    async function cancelPending(){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const row=await pending();if(!row)return {ok:true,pending:false};
      let response;try{response=await cancel(row.requestId);}catch(_e){return {ok:false,code:'unconfirmed'};}
      if(!sameSession())return {ok:false,code:'session_changed'};
      const b=response?.body;
      if(!response?.ok||b?.ok!==true||b.requestId!==row.requestId||
        !((b.outcome==='cancelled'&&b.command==='referral.cancelled')||(b.outcome==='completed'&&b.command===row.command)))
        return {ok:false,code:'unconfirmed'};
      await store.remove(row);return {ok:true,outcome:b.outcome,pending:false};
    }
    return {pending,send,check,cancelPending};
  }
  return {browserStore,create};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=REFERRAL_RECOVERY;
