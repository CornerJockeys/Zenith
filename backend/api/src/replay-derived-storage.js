// Content-addressed, immutable private derived objects. No inline fallback for R2 rows.
const segment = v => {
  const s=String(v??"");
  if(!s||s==="."||s===".."||s.length>200)throw new Error("invalid_derived_identity");
  return encodeURIComponent(s);
};
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
export async function storeDerivedMatchJson(bucket,{leagueId,seasonId,matchId,kind,id,value}){
  return storeDerivedSessionJson(bucket,{leagueId,seasonId,sessionType:"MATCH",sessionId:matchId,kind,id,value});
}
export async function storeDerivedSessionJson(bucket,{leagueId,seasonId,sessionType,sessionId,kind,id,value}){
  if(!["MATCH","SCRIM"].includes(sessionType))throw new Error("invalid_session_type");
  if(!bucket)throw new Error("derived_storage_unavailable");
  if(!["parsed","published"].includes(kind))throw new Error("invalid_derived_kind");
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  const sha256=await digest(bytes);
  const key=["leagues",segment(leagueId),"seasons",segment(seasonId),sessionType==="MATCH"?"matches":"scrims",segment(sessionId),kind,segment(id),sha256+".json"].join("/");
  let object=await bucket.head(key);
  if(!object){
    object=await bucket.put(key,bytes,{onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:"application/json"},customMetadata:{sha256}});
    if(!object)object=await bucket.head(key);
  }
  if(!object||object.size!==bytes.byteLength||object.customMetadata?.sha256!==sha256)throw new Error("derived_object_conflict");
  return {key,sha256};
}
export async function readDerivedJson(bucket,{key,sha256,legacyJson}){
  if(key==null&&sha256==null)return legacyJson==null?null:JSON.parse(legacyJson);
  if(!bucket||!key||! /^[a-f0-9]{64}$/.test(sha256??""))throw new Error("derived_storage_unavailable");
  const object=await bucket.get(key);
  if(!object)throw new Error("derived_object_missing");
  const bytes=await object.arrayBuffer();
  if(await digest(bytes)!==sha256)throw new Error("derived_object_corrupt");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
