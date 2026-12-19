import {rawReplayKey,MAX_REPLAY_BYTES} from "../replay-r2-archive.js";
export async function inspectSandboxEvidence(env,leagueId,type,sessionId){
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="testing")throw Error("test_environment_required");
 if(!["matches","scrims"].includes(type)||!/^sandbox-[A-Za-z0-9-]{1,100}$/.test(sessionId))throw Error("invalid_fixture");
 const db=env.OPS_CONTROL_DB,bucket=env.RECORDINGS_BUCKET;
 const match=type==="matches";
 const session=await db.prepare(match?"SELECT season_id,status FROM matches WHERE league_id=? AND match_id=?":"SELECT season_id,status FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,sessionId).first();
 if(!session||session.season_id!=="sandbox-weekend")return null;
 const {results}=await db.prepare(match?
 "SELECT submission_id AS receiptId,submitting_tmid_number AS tmid,credited_franchise_key AS creditedTeam,status,raw_object_key AS objectKey,content_sha256 AS sha256,raw_byte_length AS byteLength FROM match_replay_submissions WHERE league_id=? AND match_id=? ORDER BY created_at,submission_id LIMIT 51":
 "SELECT receipt_id AS receiptId,tmid_number AS tmid,status,raw_object_key AS objectKey,raw_sha256 AS sha256,raw_byte_length AS byteLength,archived_at AS archivedAt FROM scrim_recording_receipts WHERE league_id=? AND scrim_id=? ORDER BY received_at,receipt_id LIMIT 51").bind(leagueId,sessionId).all();
 const receipts=[];
 for(const row of (results??[]).slice(0,50)){
  const expected=rawReplayKey({leagueId,seasonId:session.season_id,sessionType:match?"MATCH":"SCRIM",sessionId,receiptId:row.receiptId});
  let integrity="not_archived";
  if(row.objectKey){
   if(row.objectKey!==expected)integrity="identity_mismatch";
   else{
    const object=await bucket.head(expected);
    integrity=!object?"missing":object.size===Number(row.byteLength)&&object.size<=MAX_REPLAY_BYTES&&object.customMetadata?.sha256===row.sha256&&object.customMetadata?.receiptId===row.receiptId?"metadata_matches":"metadata_mismatch";
   }
  }
  const {objectKey,...safe}=row;
  receipts.push({...safe,integrity});
 }
 return {sessionId,type,status:session.status,receipts,truncated:(results??[]).length>50};
}

// Verify one specific receipt's actual archived bytes. Never accept a client-supplied R2 key.
// Operator-only route; raw account names, secrets and full evidence are not returned.
export async function verifySandboxReceipt(env,leagueId,type,sessionId,receiptId){
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="testing")throw Error("test_environment_required");
 if(!["matches","scrims"].includes(type)||!/^sandbox-[A-Za-z0-9-]{1,100}$/.test(sessionId)||!/^[A-Za-z0-9-]{1,120}$/.test(receiptId))throw Error("invalid_fixture");
 const db=env.OPS_CONTROL_DB,bucket=env.RECORDINGS_BUCKET;
 const match=type==="matches";
 const row=await db.prepare(match?
 "SELECT m.season_id,s.raw_object_key AS objectKey,s.content_sha256 AS sha256,s.raw_byte_length AS byteLength FROM match_replay_submissions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id WHERE s.league_id=? AND s.match_id=? AND s.submission_id=?":
 "SELECT m.season_id,s.raw_object_key AS objectKey,s.raw_sha256 AS sha256,s.raw_byte_length AS byteLength FROM scrim_recording_receipts s JOIN scrim_intake_sessions m ON m.league_id=s.league_id AND m.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=? AND s.receipt_id=?").bind(leagueId,sessionId,receiptId).first();
 if(!row||row.season_id!=="sandbox-weekend")return null;
 const result={sessionId,type,receiptId,sha256:row.sha256??null,byteLength:row.byteLength??null};
 if(!row.objectKey)return {...result,integrity:"not_archived"};
 const key=rawReplayKey({leagueId,seasonId:row.season_id,sessionType:match?"MATCH":"SCRIM",sessionId,receiptId});
 if(row.objectKey!==key)return {...result,integrity:"identity_mismatch"};
 const object=await bucket.get(key);
 if(!object)return {...result,integrity:"missing"};
 if(!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_REPLAY_BYTES||object.size!==Number(row.byteLength)||object.customMetadata?.receiptId!==receiptId||object.customMetadata?.sha256!==row.sha256)return {...result,integrity:"metadata_mismatch"};
 const bytes=await object.arrayBuffer();
 if(bytes.byteLength!==object.size)return {...result,integrity:"byte_mismatch"};
 const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(actual!==row.sha256)return {...result,integrity:"byte_mismatch"};
 // Evidence is immutable. This diagnostic neither parses official results nor changes receipt state.
 let journal=null;
 try{
  const root=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(root?.source==="zenith-recorder"&&root.schemaVersion===1&&Array.isArray(root.events)){
   const events=root.events;
   const sequenceValid=events.length===root.eventCount&&events.every((e,i)=>e?.sequence===i);
   const kinds=Object.create(null),allowed=new Set(["session_open","room_context","round_begin","round_end","round_interrupted","finish_observation","finish_score_observation","finish_confirmation","finish_order_observation","respawn_observation","race_context_observation","team_context_observation","roster_observation","player_not_observed","checkpoint_observation","podium","capture_stopped"]);
   const finishes=[];
   for(const e of events){
    if(allowed.has(e?.kind))kinds[e.kind]=(kinds[e.kind]??0)+1;
    if(e?.kind==="finish_observation"&&finishes.length<100){
     const d=e.data??{};
     finishes.push({sequence:e.sequence,roundIndex:Number.isSafeInteger(d.roundIndex)?d.roundIndex:null,finishTimeMs:Number.isSafeInteger(d.finishTimeMs)?d.finishTimeMs:null,roundAssociation:d.roundAssociation==="observed_attempt"?"observed_attempt":"uncertain"});
    }
   }
   journal={eventCount:events.length,sequenceValid,complete:root.complete===true,kinds,finishes,finishesTruncated:(kinds.finish_observation??0)>finishes.length};
  }
 }catch{}
 return {...result,integrity:"bytes_verified",journal};
}
