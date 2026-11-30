// Read-only personal session history. Receipt ownership and competitive credit
// remain separate. The transport must resolve and authenticate the actor.
const PAGE_SIZE=3, CURSOR_TTL=300;
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const encode=x=>btoa(JSON.stringify(x)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function decode(value,a,now) {
 if(value===null)return null;
 try {
  if(typeof value!=="string"||!/^[A-Za-z0-9_-]{1,1024}$/.test(value))throw Error();
  const c=JSON.parse(atob(value.replace(/-/g,"+").replace(/_/g,"/")));
  if(c.v!==1||c.league!==a.leagueId||c.actor!==a.tmidNumber||c.environment!==a.environment||
     !positive(c.asOf)||c.asOf>now||now-c.asOf>CURSOR_TTL||!positive(c.time)||c.time>c.asOf||!key(c.id))throw Error();
  return c;
 }catch{throw Error("invalid_or_expired_scrim_history_cursor");}
}
const SQL=`
WITH actor AS (
 SELECT league_id,tmid_number FROM player_records
 WHERE league_id=? AND tmid_number=? AND discord_user_id=?
), page AS MATERIALIZED (
 SELECT s.league_id,s.scrim_id,s.season_id,s.queue_key,s.policy,s.status,s.created_at,s.closed_at,s.evidence_revision
 FROM actor a
 JOIN scrim_intake_participants p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number
 JOIN scrim_intake_sessions s ON s.league_id=p.league_id AND s.scrim_id=p.scrim_id
 WHERE (?=0 OR s.season_id='sandbox-weekend') AND s.created_at<=?
 AND (? IS NULL OR (s.created_at,s.scrim_id)<(?,?))
 ORDER BY s.created_at DESC,s.scrim_id DESC LIMIT 4
)
SELECT s.scrim_id,s.season_id,s.queue_key,s.policy,s.status,s.created_at,s.closed_at,s.evidence_revision,
 COALESCE(z.evidence_revision,d.evidence_revision,c.evidence_revision) AS review_evidence_revision,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h
   WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id) AS held,
 EXISTS(SELECT 1 FROM scrim_accepted_results x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id) AS legacy_result_present
FROM actor a LEFT JOIN page s ON s.league_id=a.league_id
LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
LEFT JOIN scrim_development_reviews d ON d.league_id=s.league_id AND d.scrim_id=s.scrim_id
LEFT JOIN scrim_scoring_reviews c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id
ORDER BY s.created_at DESC,s.scrim_id DESC`;
function project(r) {
 return {sessionId:r.scrim_id,seasonId:r.season_id,queueKey:r.queue_key,policy:r.policy,
  lifecycle:r.status,createdAt:r.created_at,closedAt:r.closed_at??null,
  reviewState:r.held?"under_review":r.review_evidence_revision==null?"not_reviewed":
   r.status!=="closed"||r.review_evidence_revision!==r.evidence_revision?"stale_evidence":"review_recorded",
  officialResultState:r.legacy_result_present?"unconfirmed_legacy_record":"not_confirmed"};
}
export async function readPlayerScrimHistory(db,a,{now=Math.floor(Date.now()/1000),cursor=null}={}) {
 if(!key(a.leagueId)||!positive(a.tmidNumber)||typeof a.discordUserId!=="string"||
    !/^\d{5,32}$/.test(a.discordUserId)||!["production","testing"].includes(a.environment)||!positive(now)){
  throw Error("invalid_scrim_history_scope");
 }
 const c=decode(cursor,a,now),asOf=c?.asOf??now;
 const rows=(await db.prepare(SQL).bind(a.leagueId,a.tmidNumber,a.discordUserId,
  Number(a.environment==="testing"),asOf,c?.time??null,c?.time??null,c?.id??null).all()).results;
 if(!Array.isArray(rows))throw Error("scrim_history_unavailable");
 if(!rows.length)throw Error("scrim_history_identity_not_found");
 const available=rows.filter(r=>r.scrim_id!==null), selected=available.slice(0,PAGE_SIZE), last=selected.at(-1);
 const hasMore=available.length>PAGE_SIZE;
 return {schema:"zenith.scrim-player-history.v1",asOf,sessions:selected.map(project),hasMore,
  nextCursor:hasMore?encode({v:1,league:a.leagueId,actor:a.tmidNumber,environment:a.environment,asOf,time:last.created_at,id:last.scrim_id}):null};
}
