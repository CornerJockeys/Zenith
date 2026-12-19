import {scrimProgress} from "./owned-receipt-status.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const identity=(db,a)=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId).first();
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
function parseCursor(value,a,now){
 if(value===null)return null;
 try{
  if(typeof value!=="string"||!/^[A-Za-z0-9_-]{1,512}$/.test(value))throw Error();
  const c=JSON.parse(atob(value.replace(/-/g,"+").replace(/_/g,"/")));
  if(c.v!==1||c.league!==a.leagueId||c.actor!==a.tmidNumber||c.environment!==a.environment||!pos(c.asOf)||c.asOf>now||now-c.asOf>300||!pos(c.time)||c.time>c.asOf||!key(c.id)||!Number.isSafeInteger(c.g)||c.g<0)throw Error();
  return c;
 }catch{fail("invalid_scrim_history_cursor");}
}
const cursorFor=(a,asOf,g,r)=>btoa(JSON.stringify({v:1,league:a.leagueId,actor:a.tmidNumber,environment:a.environment,asOf,g,time:r.created_at,id:r.scrim_id})).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const sql=`
WITH page AS (
 SELECT s.* FROM scrim_intake_participants p JOIN scrim_intake_sessions s ON s.league_id=p.league_id AND s.scrim_id=p.scrim_id
 WHERE p.league_id=? AND p.tmid_number=? AND (?=0 OR s.season_id='sandbox-weekend') AND s.created_at<=?
 AND (? IS NULL OR (s.created_at,s.scrim_id)<(?,?))
 ORDER BY s.created_at DESC,s.scrim_id DESC LIMIT 4
)
SELECT s.scrim_id,s.season_id,s.queue_key,s.policy,s.status,s.created_at,s.closed_at,s.evidence_revision,p.plan_sha256,
 COALESCE(z.revision,CASE WHEN d.scrim_id IS NOT NULL OR c.scrim_id IS NOT NULL THEN 0 END) AS review_revision,
 COALESCE(z.evidence_revision,d.evidence_revision,c.evidence_revision) AS review_evidence_revision,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id) AS held,
 EXISTS(SELECT 1 FROM scrim_accepted_results t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id) AS accepted_record_exists,
 CASE WHEN EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.status='review') THEN 'review_required'
 WHEN EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.archived_at IS NULL) THEN 'awaiting_archive'
 WHEN EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.status='pending') THEN 'archived'
 WHEN EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.status='parsed' AND r.archived_at IS NOT NULL) THEN 'parsed'
 ELSE 'none' END AS evidence_state
 FROM page s LEFT JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
 LEFT JOIN scrim_development_reviews d ON d.league_id=s.league_id AND d.scrim_id=s.scrim_id
 LEFT JOIN scrim_scoring_reviews c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id
 ORDER BY s.created_at DESC,s.scrim_id DESC`;
export async function readPlayerScrimHistory(db,a,{now=Math.floor(Date.now()/1000),cursor=null}={}){
 if(!key(a.leagueId)||!pos(a.tmidNumber)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["testing","production"].includes(a.environment)||!pos(now))fail("invalid_scrim_history_scope");
 if(!await identity(db,a))fail("scrim_history_owner_required");
 const c=parseCursor(cursor,a,now),asOf=c?.asOf??now,g=await generation(db,a.leagueId);
 if(c&&c.g!==g)fail("scrim_history_context_changed");
 const read=async()=> (await db.prepare(sql).bind(a.leagueId,a.tmidNumber,Number(a.environment==="testing"),asOf,c?.time??null,c?.time??null,c?.id??null).all()).results??[];
 const rows=await read();
 if(rows.some(r=>!key(r.scrim_id)||!key(r.season_id)||!key(r.queue_key)||!pos(r.created_at))||JSON.stringify(rows)!==JSON.stringify(await read())||g!==await generation(db,a.leagueId)||!await identity(db,a))fail("scrim_history_context_changed");
 const page=rows.slice(0,3),hasMore=rows.length>3;
 return {schema:"zenith.scrim-history.v1",asOf,hasMore,nextCursor:hasMore?cursorFor(a,asOf,g,page.at(-1)):null,sessions:page.map(r=>{const p=scrimProgress(r);return {sessionId:r.scrim_id,seasonId:r.season_id,queueKey:r.queue_key,policy:r.policy,status:r.status,createdAt:r.created_at,closedAt:r.closed_at??null,evidenceState:r.evidence_state,reviewState:p.reviewState,officialResult:p.officialResult,competitiveCreditConfirmed:false};})};
}
