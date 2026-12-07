/* ============================================================
   files.js - Legacy document-file client.

   The hosted API does not implement these file routes. The legacy standalone
   server implements them without document-level authorization or malware
   scanning; a session alone is not proof of appropriate access. Do not treat
   these routes as secure sharing or as an approved clinical document vault.
   Existing files and document metadata are not migrated or deleted here.
   ============================================================ */

const RETENTION = [
  { id:'clinical',   label:'Clinical record',       years:7,  note:'Legacy label only; retention is not verified or enforced. Consult an authorized records officer.' },
  { id:'employment', label:'Employment record',     years:7,  note:'Legacy label only; retention is not verified or enforced. Consult an authorized records officer.' },
  { id:'finance',    label:'Finance record',        years:7,  note:'Legacy label only; retention is not verified or enforced. Consult an authorized records officer.' },
  { id:'permanent',  label:'Permanent record',      years:null, note:'Legacy label only; retention is not verified or enforced. Consult an authorized records officer.' },
  { id:'standard',   label:'General document',      years:3,  note:'Legacy label only; retention is not verified or enforced. Consult an authorized records officer.' }
];
const RETENTION_BY_ID = Object.fromEntries(RETENTION.map(r=>[r.id,r]));

/* The classification on the document record decides the retention class,
   unless a person with authority chooses otherwise. */
const RETENTION_FOR_CLASS = {
  clinical:'clinical', identification:'permanent', hospital:'clinical',
  internal_photo:'standard', story_material:'standard', restricted:'permanent'
};

function bytesToBase64(bytes){
  let out='';
  const chunk=0x8000;
  for(let i=0;i<bytes.length;i+=chunk){
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i+chunk)));
  }
  return btoa(out);
}

const FILEVAULT = {
  available(){
    const hosted=/^https?:/.test(location.protocol||'');
    const session=typeof SYNC!=='undefined' && SYNC.sessionToken;
    return hosted && !!session;
  },
  unavailableMessage:'A live server session is required. Secure document sharing and malware scanning are not configured.',

  session(){
    if(typeof SYNC==='undefined' || !SYNC.sessionToken || typeof AUTH==='undefined' || !AUTH.user) return null;
    return {token:SYNC.sessionToken,user:AUTH.user,id:AUTH.user.id,username:AUTH.user.username};
  },
  sameSession(s){
    return !!s && typeof SYNC!=='undefined' && SYNC.sessionToken===s.token && typeof AUTH!=='undefined' &&
      AUTH.user===s.user && AUTH.user.id===s.id && AUTH.user.username===s.username;
  },
  headers(token){
    const h={'Content-Type':'application/json','Accept':'application/json'};
    if(token) h['X-CareLink-Session']=token;
    return h;
  },

  /* Read a File chosen in a form into bytes, with a size check before it
     leaves the device. */
  async read(file, limitMb=8){
    if(!file || !file.size) return {ok:false, msg:'Choose a file first.'};
    if(file.size > limitMb*1024*1024) return {ok:false, msg:`The file is ${(file.size/1048576).toFixed(1)} MB. The limit is ${limitMb} MB.`};
    const buffer=await file.arrayBuffer();
    return {ok:true, bytes:new Uint8Array(buffer), name:file.name||'document', mime:file.type||'application/octet-stream'};
  },

  async digest(bytes){
    try{
      if(typeof crypto==='undefined' || !crypto.subtle) return null;
      const hash=await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
    }catch(e){ return null; }
  },

  async store(file, meta={}){
    if(!this.available()) return {ok:false, msg:this.unavailableMessage};
    if(!/^https?:/.test(location.protocol||''))
      return {ok:false, msg:'The application is open as a file, so there is no host to store the document on. Open it from the address the host prints.'};
    if(typeof SYNC==='undefined' || !SYNC.sessionToken)
      return {ok:false, msg:'No live session with the host. Reconnect under Central database, then upload again.'};
    const session=this.session();
    if(!session) return {ok:false, msg:this.unavailableMessage};
    let sent=false;
    try{
      const read=await this.read(file);
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed before the file was sent. No upload was started.'};
      if(!read.ok) return read;
      const sha=await this.digest(read.bytes);
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed before the file was sent. No upload was started.'};
      const retention = meta.retention || RETENTION_FOR_CLASS[meta.classification] || 'standard';
      sent=true;
      const r=await fetch('/api/files',{method:'POST',headers:this.headers(session.token),
        body:JSON.stringify({name:read.name, mime:read.mime, data:bytesToBase64(read.bytes),
          patient:meta.patientId||null, kind:meta.kind||'document', retention,
          note:meta.note||''})});
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed during the upload. Its storage outcome is unknown; do not assume it failed.'};
      const body=await r.json().catch(()=>({}));
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed during the upload. Its storage outcome is unknown; do not assume it failed.'};
      if(!r.ok) return {ok:false, msg:body.error||'The host refused the file.'};
      if(body.ok!==true || !/^[A-Za-z0-9_-]{6,60}$/.test(String(body.id||'')) ||
         !/^[a-f0-9]{64}$/i.test(String(body.sha256||'')) || body.bytes!==read.bytes.length ||
         (sha && body.sha256.toLowerCase()!==sha.toLowerCase()))
        return {ok:false, msg:'The host response did not confirm the file and its digest. Its storage outcome is unknown.'};
      return {ok:true, id:body.id, sha256:body.sha256, bytes:body.bytes, retention, name:read.name, mime:read.mime};
    }catch(e){
      if(!this.sameSession(session)) return {ok:false, msg:sent?'The session changed during the upload. Its storage outcome is unknown; do not assume it failed.':'The session changed before the file was sent. No upload was started.'};
      return {ok:false, msg:sent?'The upload could not be confirmed. Its storage outcome is unknown; do not assume it failed.':'The file could not be prepared; no upload was started.'};
    }
  },

  /* Opens the stored file through the host, with the session header. A plain
     link would not carry the header, so the bytes are fetched and shown from
     a local object URL. */
  async open(id){
    if(!this.available()) return {ok:false, msg:this.unavailableMessage};
    const session=this.session();
    if(!session) return {ok:false, msg:this.unavailableMessage};
    if(typeof id!=='string' || !/^[A-Za-z0-9_-]{6,60}$/.test(id))return {ok:false, msg:'The file reference is invalid.'};
    try{
      const r=await fetch('/api/files/'+encodeURIComponent(id),{headers:{'X-CareLink-Session':session.token}});
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed; the file was not opened.'};
      if(!r.ok) return {ok:false, msg:'The file could not be read. It may have been removed by an administrator.'};
      // This only checks consistency with the same host's headers. It is not
      // authentication, malware scanning, or document-level authorization.
      const length=r.headers?.get('content-length'), expected=r.headers?.get('x-carelink-sha256');
      if(typeof length!=='string' || !/^(0|[1-9][0-9]*)$/.test(length) ||
         !Number.isSafeInteger(Number(length)) || Number(length)>40*1024*1024 ||
         typeof expected!=='string' || !/^[a-f0-9]{64}$/.test(expected))
        return {ok:false, msg:'The file response could not be checked. The file was not opened.'};
      const blob=await r.blob();
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed; the file was not opened.'};
      if(blob.size!==Number(length))return {ok:false, msg:'The file response could not be checked. The file was not opened.'};
      const bytes=new Uint8Array(await blob.arrayBuffer());
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed; the file was not opened.'};
      const sha=await this.digest(bytes);
      if(!this.sameSession(session)) return {ok:false, msg:'The session changed; the file was not opened.'};
      if(bytes.length!==Number(length) || sha!==expected)return {ok:false, msg:'The file response could not be checked. The file was not opened.'};
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url; a.target='_blank'; a.rel='noopener'; a.download=id;
      document.body.appendChild(a); a.click();
      setTimeout(()=>{ try{ a.remove(); URL.revokeObjectURL(url); }catch(e){} }, 30000);
      return {ok:true};
    }catch(e){ return {ok:false, msg:'The file could not be read.'}; }
  },

  async list(){
    if(!this.available()) return [];
    const session=this.session();
    if(!session) return [];
    try{
      const r=await fetch('/api/files',{headers:{'X-CareLink-Session':session.token}});
      if(!this.sameSession(session)) return [];
      const body=await r.json();
      if(!this.sameSession(session)) return [];
      return r.ok && Array.isArray(body.files)? body.files : [];
    }catch(e){ return []; }
  },

  label(retention){ return (RETENTION_BY_ID[retention]||RETENTION_BY_ID.standard).label; }
};
