// Internal intake only. Caller supplies authenticated TMID, never a client-declared actor.
import {rawReplayKey,MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
import {parseMatchExport} from "./match-export-parser.js";
import {storeDerivedSessionJson} from "./replay-derived-storage.js";
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function archiveScrimRecording(db,bucket,{leagueId,scrimId,actorTmid,uploadUuid,bytes}){
 if(!db||!bucket)throw new Error("scrim_storage_unavailable");
 if(!Number.isSafeInteger(actorTmid)||actorTmid<1||!uuid.test(uploadUuid??""))throw new Error("invalid_upload_identity");
 if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength||bytes.byteLength>MAX_REPLAY_BYTES)throw new Error("invalid_replay_size");
 uploadUuid=uploadUuid.toLowerCase();
 const session=await db.prepare(`SELECT s.season_id,s.status FROM scrim_intake_sessions s JOIN scrim_intake_participants p
 ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=? AND p.tmid_number=?`)
 .bind(leagueId,scrimId,actorTmid).first();
 if(!session||session.status==="cancelled")throw new Error("scrim_submission_not_authorized");
 const hash=await sha(bytes);
 // Stable per-actor receipt identity: different players may independently submit identical bytes.
 const receiptId=await sha(new TextEncoder().encode(JSON.stringify([leagueId,actorTmid,uploadUuid])));
 const key=rawReplayKey({leagueId,seasonId:session.season_id,sessionType:"SCRIM",sessionId:scrimId,receiptId});
 const lookup=()=>db.prepare("SELECT scrim_id,raw_object_key,raw_sha256,raw_byte_length FROM scrim_recording_receipts WHERE league_id=? AND tmid_number=? AND upload_uuid=?").bind(leagueId,actorTmid,uploadUuid).first();
 const matches=row=>row.scrim_id===scrimId&&row.raw_object_key===key&&row.raw_sha256===hash&&Number(row.raw_byte_length)===bytes.byteLength;
 const previous=await lookup();
 if(previous&&!matches(previous))throw new Error("retry_identity_conflict");
 // Reserve receipt before object write so retries cannot change session or bytes.
 if(!previous){
 await db.prepare(`INSERT INTO scrim_recording_receipts(receipt_id,league_id,scrim_id,tmid_number,upload_uuid,raw_object_key,raw_sha256,raw_byte_length,received_at)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(league_id,tmid_number,upload_uuid) DO NOTHING`)
 .bind(receiptId,leagueId,scrimId,actorTmid,uploadUuid,key,hash,bytes.byteLength,Math.floor(Date.now()/1000)).run();
 const saved=await lookup();if(!saved||!matches(saved))throw new Error("retry_identity_conflict");
 }
 let object=await bucket.head(key);
 if(!object){object=await bucket.put(key,bytes,{onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:"application/json"},customMetadata:{sha256:hash,receiptId}});if(!object)object=await bucket.head(key);}
 if(!object||object.size!==bytes.byteLength||object.customMetadata?.sha256!==hash||object.customMetadata?.receiptId!==receiptId)throw new Error("archive_evidence_conflict");
 await db.prepare("UPDATE scrim_recording_receipts SET archived_at=? WHERE receipt_id=? AND archived_at IS NULL").bind(Math.floor(Date.now()/1000),receiptId).run();
 return {receiptId,sha256:hash,archived:true};
}

// Parse only closed sessions; this does not verify, publish, or award Elo.
export async function parsePendingScrimRecordings(db,bucket,leagueId,{limit=8}={}){
 if(!db||!bucket)return {parsed:0,review:0};
 const rows=await db.prepare(`SELECT r.*,s.season_id FROM scrim_recording_receipts r JOIN scrim_intake_sessions s
 ON s.league_id=r.league_id AND s.scrim_id=r.scrim_id WHERE r.league_id=? AND r.status='pending' AND r.archived_at IS NOT NULL AND s.status='closed'
 ORDER BY r.received_at,r.receipt_id LIMIT ?`).bind(leagueId,Math.max(1,Math.min(20,limit))).all();
 let parsed=0,review=0;
 for(const row of rows.results??[]){
 const object=await bucket.get(row.raw_object_key);
 if(!object){
 const result=await db.prepare("UPDATE scrim_recording_receipts SET status='review' WHERE receipt_id=? AND status='pending'").bind(row.receipt_id).run();
 review+=Number(result.meta?.changes??0);continue;
 }
 const bytes=await object.arrayBuffer();
 let value;
 try{
 if(bytes.byteLength!==Number(row.raw_byte_length)||await sha(bytes)!==row.raw_sha256)throw new Error("corrupt_raw");
 value=parseMatchExport(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
 if(!value.maps.length)throw new Error("empty_recording");
 }catch{
 const result=await db.prepare("UPDATE scrim_recording_receipts SET status='review' WHERE receipt_id=? AND status='pending'").bind(row.receipt_id).run();
 review+=Number(result.meta?.changes??0);continue;
 }
 const stored=await storeDerivedSessionJson(bucket,{leagueId,seasonId:row.season_id,sessionType:"SCRIM",sessionId:row.scrim_id,kind:"parsed",id:row.receipt_id,value:{...value,session_type:"SCRIM",session_id:row.scrim_id}});
 const result=await db.prepare("UPDATE scrim_recording_receipts SET status='parsed',parsed_object_key=?,parsed_sha256=? WHERE receipt_id=? AND status='pending'").bind(stored.key,stored.sha256,row.receipt_id).run();
 parsed+=Number(result.meta?.changes??0);
 }
 return {parsed,review};
}
