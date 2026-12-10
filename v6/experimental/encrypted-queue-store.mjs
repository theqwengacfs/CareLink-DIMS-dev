/* Experimental storage primitive, NOT an offline feature or a production
   integration. The caller must authenticate scope and device separately. No
   legacy storage is read, migrated, submitted or removed by this module. */
const FORMAT='carelink-experimental-queue-v1';
const ITERATIONS=600000;
const MAX_PLAINTEXT_BYTES=1024*1024;
const STORE='vaults';
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
// Keys and authenticated ownership stay private to this module, not in the
// caller's mutable snapshot object. This does not protect against hostile JS.
const handles=new WeakMap();

export class VaultError extends Error {
  constructor(code,message){super(message);this.name='VaultError';this.code=code;}
}
const fail=(code,message)=>{throw new VaultError(code,message);};
const b64=bytes=>{let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s);};
const unb64=(text,length)=>{
  if(typeof text!=='string'||text.length>2*MAX_PLAINTEXT_BYTES||!/^[A-Za-z0-9+/]*={0,2}$/.test(text))throw Error('bad encoding');
  const raw=atob(text);const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  if(length!==undefined && bytes.length!==length)throw Error('bad length');
  if(b64(bytes)!==text)throw Error('noncanonical encoding');
  return bytes;
};
const random=(crypto,n)=>crypto.getRandomValues(new Uint8Array(n));
const identityTuple=identity=>{
  if(!identity||typeof identity!=='object')fail('identity_required','An installation, account and device identity are required.');
  const tuple=[identity.installationId,identity.accountId,identity.deviceId];
  if(tuple.some(s=>typeof s!=='string'||!s.trim()||s.length>200))fail('identity_required','An installation, account and device identity are required.');
  return tuple;
};
const validatePassword=password=>{
  if(typeof password!=='string'||password.length<12||password.length>1024)fail('password_invalid','The vault passphrase must contain 12 to 1024 characters.');
};
async function deriveKey(crypto,password,salt){
  validatePassword(password);
  const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
const aad=(id,version,salt)=>encoder.encode(JSON.stringify([FORMAT,id,version,salt,ITERATIONS]));
function jsonValue(value,stack,depth,budget){
  if(--budget.left<0 || depth>32)throw Error('too complex');
  if(value===null || typeof value==='string' || typeof value==='boolean')return;
  if(typeof value==='number' && Number.isFinite(value) && !Object.is(value,-0))return;
  if(typeof value!=='object' || stack.has(value))throw Error('not JSON');
  const array=Array.isArray(value),proto=Object.getPrototypeOf(value);
  if((array && proto!==Array.prototype) || (!array && proto!==Object.prototype && proto!==null))throw Error('not a plain JSON container');
  if(Object.getOwnPropertySymbols(value).length)throw Error('symbol');
  const keys=Object.getOwnPropertyNames(value);
  if(array){
    if(keys.length!==value.length+1 || !keys.includes('length'))throw Error('sparse or extended array');
    for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,String(i)))throw Error('sparse array');
  }
  stack.add(value);
  for(const k of keys){
    if(array && k==='length')continue;
    const descriptor=Object.getOwnPropertyDescriptor(value,k);
    if(!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor,'value'))throw Error('not a JSON data property');
    jsonValue(descriptor.value,stack,depth+1,budget);
  }
  stack.delete(value);
}
function freezeJson(value){
  if(value && typeof value==='object'){
    for(const child of Object.values(value))freezeJson(child);
    Object.freeze(value);
  }
  return value;
}
function plaintext(identity,payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))fail('payload_invalid','The queue snapshot must be an object.');
  let bytes;
  try{jsonValue(payload,new Set(),0,{left:100000});bytes=encoder.encode(JSON.stringify({identity,payload}));}
  catch{fail('payload_invalid','The queue snapshot must contain only complete JSON data.');}
  if(bytes.length>MAX_PLAINTEXT_BYTES)fail('payload_too_large','Queue snapshot exceeds the experimental vault limit; nothing was saved.');
  return bytes;
}
// Reuse the same strict, bounded JSON validation for experimental callers
// before an asynchronous operation. This does not authenticate the caller.
export function cloneExperimentalPayload(payload){
  return JSON.parse(decoder.decode(plaintext([],payload))).payload;
}
async function encrypt(crypto,key,id,version,salt,identity,payload){
  const bytes=plaintext(identity,payload),iv=random(crypto,12);
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(id,version,salt),tagLength:128},key,bytes);
  return {id,format:FORMAT,version,salt,iterations:ITERATIONS,iv:b64(iv),ciphertext:b64(new Uint8Array(cipher))};
}
function envelopeValid(row,id){
  return row && typeof row==='object' && row.id===id && /^[A-Za-z0-9_-]{22}$/.test(id) && row.format===FORMAT &&
    Number.isSafeInteger(row.version) && row.version>=1 && row.iterations===ITERATIONS &&
    typeof row.salt==='string' && typeof row.iv==='string' && typeof row.ciphertext==='string';
}
function readRow(db,id){
  return new Promise((resolve,reject)=>{
    let tx,req,value;
    try{tx=db.transaction(STORE,'readonly');req=tx.objectStore(STORE).get(id);}catch{reject(new VaultError('storage_unavailable','The vault could not be read.'));return;}
    req.onsuccess=()=>{value=req.result;};
    tx.oncomplete=()=>resolve(value);
    tx.onabort=tx.onerror=()=>reject(new VaultError('storage_unavailable','The vault could not be read.'));
  });
}
/* Completion, not the individual request's success event, is the commit
   boundary. Encryption happens before the transaction to avoid auto-commit. */
function writeRow(db,row,expected){
  return new Promise((resolve,reject)=>{
    let tx,reason='storage_unavailable';
    try{tx=db.transaction(STORE,'readwrite');}catch{reject(new VaultError(reason,'The vault could not be saved.'));return;}
    const store=tx.objectStore(STORE);
    if(!expected){
      const add=store.add(row);
      add.onerror=()=>{if(add.error?.name==='ConstraintError')reason='vault_exists';};
    }else{
      const get=store.get(row.id);
      get.onsuccess=()=>{
        const current=get.result;
        if(!current || current.version!==expected.version || current.ciphertext!==expected.ciphertext ||
          current.iv!==expected.iv || current.salt!==expected.salt || current.format!==expected.format || current.iterations!==expected.iterations){
          reason='vault_conflict';tx.abort();return;
        }
        store.put(row);
      };
    }
    tx.oncomplete=()=>resolve();
    tx.onabort=tx.onerror=()=>reject(new VaultError(reason,reason==='vault_conflict'?'The vault changed in another writer; no replacement was saved.':'The vault could not be saved.'));
  });
}
export function openExperimentalStore(indexedDB,name){
  if(!indexedDB||typeof indexedDB.open!=='function'||typeof name!=='string'||!name)fail('storage_unavailable','IndexedDB is required.');
  return new Promise((resolve,reject)=>{
    let request,settled=false;
    try{request=indexedDB.open(name,1);}catch{reject(new VaultError('storage_unavailable','The vault database could not be opened.'));return;}
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id'});};
    request.onsuccess=()=>{if(settled){request.result.close();return;}settled=true;resolve(request.result);};
    request.onerror=request.onblocked=()=>{if(!settled){settled=true;reject(new VaultError('storage_unavailable','The vault database could not be opened.'));}};
  });
}
export async function createVault(db,crypto,identity,password,payload={operations:[]}){
  const owner=identityTuple(identity);validatePassword(password);
  const salt=b64(random(crypto,16));
  const id=b64(random(crypto,16)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const key=await deriveKey(crypto,password,unb64(salt,16));
  const row=await encrypt(crypto,key,id,1,salt,owner,payload);
  await writeRow(db,row,null);
  return {id};
}
export async function unlockVault(db,crypto,id,identity,password){
  const owner=identityTuple(identity);validatePassword(password);
  const row=await readRow(db,id);
  if(!row)fail('vault_missing','The vault was not found.');
  try{
    if(!envelopeValid(row,id))throw Error('invalid');
    const salt=unb64(row.salt,16),iv=unb64(row.iv,12),cipher=unb64(row.ciphertext);
    const key=await deriveKey(crypto,password,salt);
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(id,row.version,row.salt),tagLength:128},key,cipher);
    if(clear.byteLength>MAX_PLAINTEXT_BYTES)throw Error('oversized');
    const parsed=JSON.parse(decoder.decode(clear));
    if(!parsed||JSON.stringify(parsed.identity)!==JSON.stringify(owner)||!parsed.payload||typeof parsed.payload!=='object'||Array.isArray(parsed.payload))throw Error('invalid');
    jsonValue(parsed.payload,new Set(),0,{left:100000});
    const handle=Object.freeze({id,version:row.version,payload:freezeJson(parsed.payload)});
    handles.set(handle,{key,owner,row});
    return handle;
  }catch{fail('unlock_failed','The vault could not be unlocked or verified.');}
}
export async function saveVault(db,crypto,handle,payload){
  const privateState=handle && handles.get(handle);
  if(!privateState || !envelopeValid(privateState.row,handle.id) || handle.version!==privateState.row.version || handle.version>=Number.MAX_SAFE_INTEGER)
    fail('invalid_handle','Unlock the current vault before saving.');
  const {key,owner}=privateState;
  // Clone before the asynchronous crypto/commit boundary. A caller editing
  // its object in flight must not change what this handle claims was saved.
  const snapshot=JSON.parse(decoder.decode(plaintext(owner,payload))).payload;
  const row=await encrypt(crypto,key,handle.id,handle.version+1,privateState.row.salt,owner,snapshot);
  await writeRow(db,row,privateState.row);
  // Return an independent snapshot; callers must discard stale handles after a
  // conflict and explicitly reconcile rather than retrying stale state.
  const next=Object.freeze({id:handle.id,version:row.version,payload:freezeJson(snapshot)});
  handles.set(next,{key,owner,row});
  return next;
}
