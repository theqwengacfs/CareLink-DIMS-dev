/* Referral retry journal. Only an account key, random request ID, command and
   salted payload fingerprint are persisted: never patient details or tokens.
   A lost payload must be re-entered exactly after reload. This is not a general
   encrypted offline outbox and must not be used for other workflows. */
const REFERRAL_RECOVERY = (()=>{
  function browserStore(){
    const open=()=>new Promise((resolve,reject)=>{
      if(!globalThis.indexedDB)return reject(Error('Persistent browser storage is unavailable.'));
      const req=globalThis.indexedDB.open('carelink-referral-recovery-v1',1);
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
      remove:row=>transact('readwrite',(s,done)=>{const r=s.get(row.account);r.onsuccess=()=>{
        // Do not remove a different marker installed while confirmation was in flight.
        if(r.result && JSON.stringify(r.result)===JSON.stringify(row)){s.delete(row.account);done(true);}else done(false);
      };})
    };
  }
  const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  function create({store,crypto,account,sameSession,post,receipt}){
    async function fingerprint(id,command,payload){
      if(!crypto?.subtle || typeof TextEncoder!=='function')throw Error('Secure recovery is unavailable.');
      const bytes=new TextEncoder().encode(JSON.stringify([id,command,payload]));
      return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
    }
    async function pending(){return store.get(account);}
    const validRow=row=>Boolean(row && row.account===account && typeof row.requestId==='string' &&
      /^[A-Za-z0-9_-]{12,100}$/.test(row.requestId) && typeof row.command==='string' && row.command &&
      typeof row.fingerprint==='string' && /^[a-f0-9]{64}$/.test(row.fingerprint));
    async function send(command,payload){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const snapshot=JSON.parse(JSON.stringify(payload));
      let row=await pending(),created=false;
      if(!row){
        if(!crypto || typeof crypto.getRandomValues!=='function')throw Error('Secure recovery is unavailable.');
        const requestId=hex(crypto.getRandomValues(new Uint8Array(24)));
        // The marker denotes an attempted/possibly attempted request even if
        // the page closes before transmission. A later page must never guess.
        row={account,requestId,command,fingerprint:await fingerprint(requestId,command,snapshot),version:'referral-recovery-v2'};
        if(!sameSession())return {ok:false,code:'session_changed'};
        // IndexedDB add commits atomically; only the winner may issue the POST.
        try{await store.add(row);created=true;}catch(_e){row=await pending();if(!row)throw Error('The recovery marker could not be saved; nothing was sent.');}
      }
      if(!validRow(row))return {ok:false,code:'marker_invalid'};
      if(row.command!==command||row.fingerprint!==await fingerprint(row.requestId,command,snapshot))return {ok:false,code:'different_action'};
      if(!sameSession())return {ok:false,code:'session_changed'};
      // A missing receipt can also mean a restored or rolled-back server. Even
      // re-entering identical details does not authorize a second execution.
      if(!created)return {ok:false,code:'unconfirmed'};
      let response;try{response=await post({command,payload:snapshot,requestId:row.requestId});}catch(_e){return {ok:false,code:'unconfirmed'};}
      if(!sameSession())return {ok:false,code:'session_changed'};
      const b=response?.body;
      const ack=response?.ok && b?.ok===true && b.requestId===row.requestId &&
        ((b.duplicate===true&&b.refreshRequired===true)||((b.duplicate===undefined||b.duplicate===false)&&typeof b.id==='string'&&b.id.length>0&&Number.isSafeInteger(b.rev)&&b.rev>0));
      if(!ack)return {ok:false,code:'unconfirmed'};
      if(!await store.remove(row))return {ok:false,code:'marker_changed'};
      return {ok:true,duplicate:b.duplicate===true};
    }
    async function check(){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const row=await pending();if(!row)return {ok:true,found:false,pending:false};
      if(!validRow(row))return {ok:false,code:'marker_invalid'};
      if(!sameSession())return {ok:false,code:'session_changed'};
      let response;try{response=await receipt({requestId:row.requestId,command:row.command,fingerprint:row.fingerprint});}catch(_e){return {ok:false,code:'unconfirmed'};}
      if(!sameSession())return {ok:false,code:'session_changed'};
      const b=response?.body;
      if(!response?.ok||b?.ok!==true||b.protocol!=='referral-recovery-v2'||b.requestId!==row.requestId||
        b.command!==row.command||typeof b.found!=='boolean')return {ok:false,code:'unconfirmed'};
      if(!b.found)return {ok:true,found:false,pending:true};
      if(b.matches!==true)return {ok:false,code:'receipt_mismatch'};
      if(!await store.remove(row))return {ok:false,code:'marker_changed'};
      return {ok:true,found:true,pending:false};
    }
    async function cancelPending(){
      if(!sameSession())return {ok:false,code:'session_changed'};
      const row=await pending();if(!row)return {ok:true,pending:false};
      return {ok:false,code:'review_required',pending:true};
    }
    return {pending,send,check,cancelPending};
  }
  return {browserStore,create};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=REFERRAL_RECOVERY;
