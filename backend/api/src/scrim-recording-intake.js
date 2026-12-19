// Internal intake only. Caller supplies authenticated TMID, never a client-declared actor.
import {rawReplayKey,MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
import {parseMatchEvidence} from "./match-export-parser.js";
import {storeDerivedSessionJson} from "./replay-derived-storage.js";
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function archiveScrimRecording(db,bucket,{leagueId,scrimId,actorTmid,uploadUuid,bytes,source="unknown",discordUserId=null}){
 if(!db||!bucket)throw new Error("scrim_storage_unavailable");
 if(!Number.isSafeInteger(actorTmid)||actorTmid<1||!uuid.test(uploadUuid??""))throw new Error("invalid_upload_identity");
 if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength||bytes.byteLength>MAX_REPLAY_BYTES)throw new Error("invalid_replay_size");
 if(!["unknown","recorder","manual"].includes(source)|| (source==="unknown"?discordUserId!==null:typeof discordUserId!=="string"||!/^\d{5,32}$/.test(discordUserId)))throw Error("invalid_upload_identity");
 const actor=source==="unknown"?null:await db.prepare("SELECT discord_name FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(leagueId,actorTmid,discordUserId).first();
 if(source!=="unknown"&&!actor)throw Error("scrim_submission_not_authorized");
 const username=typeof actor?.discord_name==="string"?actor.discord_name.trim().slice(0,128)||null:null;
 uploadUuid=uploadUuid.toLowerCase();
 const session=await db.prepare(`SELECT s.season_id,s.status FROM scrim_intake_sessions s JOIN scrim_intake_participants p
 ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=? AND p.tmid_number=?`)
 .bind(leagueId,scrimId,actorTmid).first();
 if(!session||session.status==="cancelled")throw new Error("scrim_submission_not_authorized");
 const hash=await sha(bytes);
 // Stable per-actor receipt identity: different players may independently submit identical bytes.
 const receiptId=await sha(new TextEncoder().encode(JSON.stringify([leagueId,actorTmid,uploadUuid])));
 const key=rawReplayKey({leagueId,seasonId:session.season_id,sessionType:"SCRIM",sessionId:scrimId,receiptId});
 const lookup=()=>db.prepare("SELECT scrim_id,raw_object_key,raw_sha256,raw_byte_length,submission_source,submitting_username FROM scrim_recording_receipts WHERE league_id=? AND tmid_number=? AND upload_uuid=?").bind(leagueId,actorTmid,uploadUuid).first();
 const matches=row=>(row.submission_source===source||row.submission_source==="unknown"&&source==="recorder")&&row.scrim_id===scrimId&&row.raw_object_key===key&&row.raw_sha256===hash&&Number(row.raw_byte_length)===bytes.byteLength;
 const previous=await lookup();
 if(previous&&!matches(previous))throw new Error("retry_identity_conflict");
 // Reserve receipt before object write so retries cannot change session or bytes.
 if(!previous){
 await db.prepare(`INSERT INTO scrim_recording_receipts(receipt_id,league_id,scrim_id,tmid_number,upload_uuid,raw_object_key,raw_sha256,raw_byte_length,received_at,submission_source,submitting_username)
 VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(league_id,tmid_number,upload_uuid) DO NOTHING`)
 .bind(receiptId,leagueId,scrimId,actorTmid,uploadUuid,key,hash,bytes.byteLength,Math.floor(Date.now()/1000),source,username).run();
 const saved=await lookup();if(!saved||!matches(saved))throw new Error("retry_identity_conflict");
 }
 let object=await bucket.head(key);
 if(!object){object=await bucket.put(key,bytes,{onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:"application/json"},customMetadata:{sha256:hash,receiptId}});if(!object)object=await bucket.head(key);}
 if(!object||object.size!==bytes.byteLength||object.customMetadata?.sha256!==hash||object.customMetadata?.receiptId!==receiptId)throw new Error("archive_evidence_conflict");
 const stored=await bucket.get(key);
 if(!stored||stored.size!==bytes.byteLength||stored.customMetadata?.sha256!==hash||stored.customMetadata?.receiptId!==receiptId)throw Error("archive_evidence_conflict");
 const storedBytes=await stored.arrayBuffer();
 if(storedBytes.byteLength!==bytes.byteLength||await sha(storedBytes)!==hash)throw Error("archive_evidence_conflict");
 await db.prepare("UPDATE scrim_recording_receipts SET archived_at=? WHERE receipt_id=? AND archived_at IS NULL").bind(Math.floor(Date.now()/1000),receiptId).run();
 return {receiptId,sha256:hash,byteLength:bytes.byteLength,archived:true,source:(await lookup()).submission_source};
}

// Recover interrupted archival independently of session closure. Parse only closed sessions.
// The bounded hourly queue shares one lease per receipt, including recovery.
export async function parsePendingScrimRecordings(db,bucket,leagueId,{limit=8,now=Math.floor(Date.now()/1000)}={}){
 if(!db||!bucket)return {parsed:0,review:0,recovered:0,deferred:0};
 const rows=await db.prepare(`SELECT r.*,s.season_id,s.status AS session_status FROM scrim_recording_receipts r JOIN scrim_intake_sessions s
 ON s.league_id=r.league_id AND s.scrim_id=r.scrim_id WHERE r.league_id=? AND r.status='pending'
 AND (r.recovery_due_at IS NULL OR r.recovery_due_at<=?)
 AND (r.archived_at IS NULL OR s.status='closed') AND s.status!='cancelled'
 ORDER BY COALESCE(r.recovery_due_at,r.received_at),r.receipt_id LIMIT ?`).bind(leagueId,now,Math.max(1,Math.min(20,limit))).all();
 let parsed=0,review=0,recovered=0,deferred=0;
 for(const row of rows.results??[]){
  const lease=crypto.randomUUID();
  const claim=await db.prepare(`UPDATE scrim_recording_receipts SET recovery_lease=?,recovery_due_at=?
   WHERE receipt_id=? AND status='pending' AND (recovery_due_at IS NULL OR recovery_due_at<=?)`).bind(lease,now+900,row.receipt_id,now).run();
  if(Number(claim.meta?.changes??0)!==1)continue;
  let permanent=null;
  try{
   const expected=rawReplayKey({leagueId,seasonId:row.season_id,sessionType:"SCRIM",sessionId:row.scrim_id,receiptId:row.receipt_id});
   if(expected!==row.raw_object_key){permanent="archive_identity_conflict";throw Error(permanent);}
   const object=await bucket.get(expected);
   if(!object)throw Error("raw_not_yet_available");
   if(object.size!==Number(row.raw_byte_length)||object.size>MAX_REPLAY_BYTES||
      object.customMetadata?.receiptId!==row.receipt_id||object.customMetadata?.sha256!==row.raw_sha256){
     permanent="archive_evidence_conflict";throw Error(permanent);
   }
   const bytes=await object.arrayBuffer();
   if(bytes.byteLength!==Number(row.raw_byte_length)||await sha(bytes)!==row.raw_sha256){
     permanent="archive_evidence_conflict";throw Error(permanent);
   }
   const archived=await db.prepare("UPDATE scrim_recording_receipts SET archived_at=? WHERE receipt_id=? AND recovery_lease=? AND archived_at IS NULL")
    .bind(now,row.receipt_id,lease).run();
   recovered+=Number(archived.meta?.changes??0);
   if(row.session_status!=="closed"){
    await db.prepare("UPDATE scrim_recording_receipts SET recovery_lease=NULL,recovery_due_at=NULL,error_code=NULL WHERE receipt_id=? AND recovery_lease=?").bind(row.receipt_id,lease).run();
    continue;
   }
   let value;
   try{
    value=parseMatchEvidence(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
    if(!value.maps.length)throw Error("empty_recording");
   }catch{permanent="invalid_recording";throw Error(permanent);}
   const stored=await storeDerivedSessionJson(bucket,{leagueId,seasonId:row.season_id,sessionType:"SCRIM",sessionId:row.scrim_id,kind:"parsed",id:row.receipt_id,value:{...value,session_type:"SCRIM",session_id:row.scrim_id}});
   const result=await db.prepare(`UPDATE scrim_recording_receipts SET status='parsed',parsed_object_key=?,parsed_sha256=?,recovery_lease=NULL,recovery_due_at=NULL,error_code=NULL
    WHERE receipt_id=? AND status='pending' AND recovery_lease=?`).bind(stored.key,stored.sha256,row.receipt_id,lease).run();
   parsed+=Number(result.meta?.changes??0);
  }catch{
   if(permanent){
    const result=await db.prepare("UPDATE scrim_recording_receipts SET status='review',error_code=?,recovery_due_at=NULL,recovery_lease=NULL WHERE receipt_id=? AND recovery_lease=?")
     .bind(permanent,row.receipt_id,lease).run();
    review+=Number(result.meta?.changes??0);
   }else{
    const attempt=Number(row.recovery_attempts??0)+1;
    const result=await db.prepare("UPDATE scrim_recording_receipts SET recovery_attempts=?,recovery_due_at=?,recovery_lease=NULL,error_code='recovery_deferred' WHERE receipt_id=? AND recovery_lease=?")
     .bind(attempt,now+Math.min(86400,300*2**Math.min(attempt,8)),row.receipt_id,lease).run();
    deferred+=Number(result.meta?.changes??0);
   }
  }
 }
 return {parsed,review,recovered,deferred};
}
