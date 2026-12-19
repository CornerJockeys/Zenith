import {readStoredReview} from "./scrim-scoring-review.js";
import {readActiveScrimReviewSuccessor} from "./scrim-review-successor-read.js";
import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {projectScrimCandidate} from "./scrim-player-card.js";
export async function materializeScrimStatistics(db,bucket,a){
 const s=await db.prepare("SELECT * FROM current_scrim_statistics_sources WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.scrimId).first();
 if(!s)return {status:"excluded"};
 if(await db.prepare("SELECT 1 AS ok FROM scrim_statistics_cache WHERE league_id=? AND scrim_id=? AND result_sha256=?").bind(a.leagueId,a.scrimId,s.result_sha256).first())return {status:"unchanged"};
 const frozen=await readFrozenScrimPlan(db,a);let p;
 if(s.review_revision){
 const r=await readActiveScrimReviewSuccessor(db,bucket,a);
 if(r?.status!=="reviewed_candidate"||r.kind!=="scoring"||r.resultSha256!==s.result_sha256||r.revision!==s.review_revision)throw Error("scrim_statistics_source_changed");
 p=r.result.preview.candidate;
 }else{
 const row=await db.prepare("SELECT * FROM scrim_scoring_reviews WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.scrimId).first();
 if(!row||row.result_sha256!==s.result_sha256)throw Error("scrim_statistics_source_changed");
 const r=await readStoredReview(db,bucket,a,row);
 if(r.status!=="reviewed_candidate")throw Error("scrim_statistics_source_changed");
 p=r.result.preview;
 }
 const ids=(await db.prepare("SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? ORDER BY tmid_number").bind(a.leagueId,a.scrimId).all()).results??[];
 if(!frozen||frozen.sha256!==s.plan_sha256||p?.plan?.sha256!==s.plan_sha256||p.leagueId!==a.leagueId||p.scrimId!==a.scrimId||p.seasonId!==s.season_id||p.queueKey!==s.queue_key||p.policy!==s.policy||p.evidenceRevision!==s.evidence_revision||JSON.stringify(frozen.plan.participants.map(x=>x.tmidNumber).sort((a,b)=>a-b))!==JSON.stringify(ids.map(r=>r.tmid_number)))throw Error("scrim_statistics_source_changed");
 const projected=projectScrimCandidate(p.candidate,frozen.plan);
 const values=projected.players.map(({tmidNumber,displayName,points,finishes,dnfs,side})=>({tmidNumber,displayName,points,finishes,dnfs,maps:projected.maps.length,outcome:projected.outcome==="draw"?"draw":projected.outcome===side?"win":"loss"}));
 await db.prepare("INSERT INTO scrim_statistics_cache(league_id,scrim_id,result_sha256,evidence_revision,review_revision,players_json,cached_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(league_id,scrim_id,result_sha256) DO NOTHING").bind(a.leagueId,a.scrimId,s.result_sha256,s.evidence_revision,s.review_revision,JSON.stringify(values),Math.floor(Date.now()/1000)).run();
 return {status:"materialized"};
}
