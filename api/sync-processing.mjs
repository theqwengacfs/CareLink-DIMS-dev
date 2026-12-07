/* Response accounting for the legacy generic PUT. This is a comparison of
   submitted fields against the resulting in-memory snapshot, NOT an atomic
   receipt, authorization decision, provenance check or clinical validation. */
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function fieldsMatch(actual,expected,deleteNull){
 if(!object(actual)||!object(expected))return false;
 return Object.keys(expected).every(key=>{
  if(!Object.hasOwn(actual,key))return deleteNull && expected[key]===null;
  return same(actual[key],expected[key]);
 });
}
// Build each collection index at most once, after the full batch has run.
export function patchResultComparator(db){
 const indexes=new Map();
 return patch=>{
  if(!object(db)||!object(patch)||typeof patch.c!=='string')return false;
  if(patch.c==='settings'){
   if(patch.del || !object(patch.set) || !object(patch.set.value) ||
      Object.keys(patch.set).some(k=>k!=='id'&&k!=='value') ||
      (Object.hasOwn(patch.set,'id') && patch.set.id!==patch.id))return false;
   return fieldsMatch(db.settings,patch.set.value,false);
  }
  if(patch.c==='personalPrefs'){
   if(patch.del || typeof patch.id!=='string' || patch.id!==patch.id.trim() || patch.id.length>160)return false;
   return fieldsMatch(db.personalPrefs?.[patch.id],patch.set,false);
  }
  if(patch.c==='audit'){
   if(patch.del || !object(patch.set) || !Array.isArray(db.audit))return false;
   return db.audit.some(row=>same(row,patch.set));
  }
  if(!Array.isArray(db[patch.c]) || patch.id==null ||
     !['string','number'].includes(typeof patch.id) || (typeof patch.id==='number'&&!Number.isFinite(patch.id)))return false;
  if(!indexes.has(patch.c)){
   const byId=new Map();
   for(const row of db[patch.c])if(object(row) && row.id!=null){
    const items=byId.get(row.id)||[];items.push(row);byId.set(row.id,items);
   }
   indexes.set(patch.c,byId);
  }
  const rows=indexes.get(patch.c).get(patch.id)||[];
  if(patch.del)return rows.length===0;
  return rows.length===1 && fieldsMatch(rows[0],patch.set,true);
 };
}
