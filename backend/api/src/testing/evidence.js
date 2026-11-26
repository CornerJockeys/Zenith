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
