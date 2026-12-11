import {readStoredReview} from "./scrim-scoring-review.js";
import {readActiveScrimReviewSuccessor} from "./scrim-review-successor-read.js";
import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {readScrimReconciliation} from "./scrim-reconciliation.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=x=>Number.isSafeInteger(x)&&x>=0;
const pos=x=>int(x)&&x>0;
const display=(x,fallback)=>typeof x==="string"&&x.trim()?Array.from(x.replace(/[\u0000-\u001f\u007f]/g," ").trim()).slice(0,80).join("")||fallback:fallback;
const fail=x=>{throw Error(x)};
const bad=()=>fail("scrim_card_candidate_invalid");
const identity=(db,a)=>db.prepare("SELECT 1 AS ok FROM player_records p JOIN scrim_intake_participants t ON t.league_id=p.league_id AND t.tmid_number=p.tmid_number WHERE p.league_id=? AND p.tmid_number=? AND p.discord_user_id=? AND t.scrim_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId,a.scrimId).first();
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const state=(db,a)=>db.prepare(`SELECT s.season_id,s.queue_key,s.policy,s.status,s.evidence_revision,p.plan_sha256,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id) AS held,
 EXISTS(SELECT 1 FROM scrim_accepted_results t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id) AS accepted,
 EXISTS(SELECT 1 FROM scrim_development_reviews d WHERE d.league_id=s.league_id AND d.scrim_id=s.scrim_id) AS development,
 z.revision AS successor_revision,z.review_kind AS successor_kind,z.evidence_revision AS successor_evidence,z.result_sha256 AS successor_sha,
 c.evidence_revision AS scoring_evidence,c.result_sha256 AS scoring_sha
 FROM scrim_intake_sessions s LEFT JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
 LEFT JOIN scrim_scoring_reviews c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id
 WHERE s.league_id=? AND s.scrim_id=?`).bind(a.leagueId,a.scrimId).first();
const registry=async(db,a)=>(await db.prepare("SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? ORDER BY tmid_number").bind(a.leagueId,a.scrimId).all()).results?.map(r=>r.tmid_number)??[];
// Project only a validated candidate, not a second scoring model. Sum map
// counts to cross-check the recorded candidate and derive display aggregates.
export function projectScrimCandidate(c,plan){
 if(c?.schema!=="zenith.scrim-scoring-candidate.v1"||c.status!=="calculated"||c.scoringVerified!==false||c.competitiveCreditAllowed!==false||!Array.isArray(c.findings)||c.findings.length||!Array.isArray(plan?.participants)||plan.participants.length<2||plan.participants.length>64||!Array.isArray(plan.maps)||!Array.isArray(c.maps)||!c.maps.length||c.maps.length>32||c.maps.length!==plan.maps.length)bad();
 const sides=new Map(plan.participants.map(p=>[p.tmidNumber,p.side]));
 if(sides.size!==plan.participants.length||[...sides].some(([id,side])=>!pos(id)||!["A","B"].includes(side)))bad();
 const names=new Map(plan.participants.map(p=>[p.tmidNumber,display(p.name,"TM"+p.tmidNumber)]));
 const totals={A:0,B:0},players=new Map([...sides].map(([tmidNumber,side])=>[tmidNumber,{tmidNumber,displayName:names.get(tmidNumber),side,points:0,finishes:0,dnfs:0}]));
 const maps=c.maps.map((m,i)=>{
  if(m.mapIndex!==i||m.uid!==plan.maps[i]?.uid||typeof m.uid!=="string"||m.uid.length>120||!Array.isArray(m.rounds)||!m.rounds.length||m.rounds.length>512||!Array.isArray(m.players)||m.players.length!==sides.size)bad();
  const counts=new Map([...sides].map(([tmidNumber,side])=>[tmidNumber,{tmidNumber,side,points:0,finishes:0,dnfs:0,bestTimeMs:null,timingSamples:0}]));
  const seen=new Set();
  for(const r of m.rounds){
   if(!int(r.roundIndex)||seen.has(r.roundIndex)||!Array.isArray(r.players)||r.players.length!==sides.size)bad();
   seen.add(r.roundIndex);const ids=new Set();
   for(const p of r.players){
    const q=counts.get(p.tmidNumber);
    if(!q||ids.has(p.tmidNumber)||p.side!==q.side||!int(p.points)||p.points>1000000||typeof p.finished!=="boolean"||typeof p.dnf!=="boolean"||p.finished===p.dnf)bad();
    ids.add(p.tmidNumber);q.points+=p.points;q.finishes+=Number(p.finished);q.dnfs+=Number(p.dnf);
    if(Object.hasOwn(p,"finishTimeMs")){if(!p.finished||!pos(p.finishTimeMs))bad();q.bestTimeMs=q.bestTimeMs===null?p.finishTimeMs:Math.min(q.bestTimeMs,p.finishTimeMs);q.timingSamples++;}
   }
  }
  const score={A:0,B:0};
  for(const q of counts.values()){
   const recorded=m.players.filter(p=>p.tmidNumber===q.tmidNumber);
   if(recorded.length!==1||recorded[0].points!==q.points||recorded[0].finishes!==q.finishes||recorded[0].dnfs!==q.dnfs)bad();
   score[q.side]+=q.points;const total=players.get(q.tmidNumber);total.points+=q.points;total.finishes+=q.finishes;total.dnfs+=q.dnfs;
  }
  if(m.sidePoints?.A!==score.A||m.sidePoints?.B!==score.B)bad();
  totals.A+=score.A;totals.B+=score.B;
  return {mapIndex:i,uid:m.uid,mapLabel:display(plan.maps[i].key,"Map "+(i+1)),sidePoints:score,roundCount:m.rounds.length,players:[...counts.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber)};
 });
 const outcome=totals.A===totals.B?"draw":totals.A>totals.B?"A":"B";
 if(!int(totals.A)||!int(totals.B)||c.sidePoints?.A!==totals.A||c.sidePoints?.B!==totals.B||c.outcome!==outcome)bad();
 return {sidePoints:totals,outcome,players:[...players.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber),maps};
}
export async function readPlayerScrimCard(db,bucket,a){
 if(!key(a.leagueId)||!key(a.scrimId)||!pos(a.tmidNumber)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["testing","production"].includes(a.environment))fail("invalid_scrim_card_scope");
 if(!await identity(db,a))fail("scrim_card_not_found");
 const g=await generation(db,a.leagueId),s=await state(db,a),ids=await registry(db,a);
 if(!s||a.environment==="testing"&&s.season_id!=="sandbox-weekend")fail("scrim_card_not_found");
 let status="not_reviewed",performance=null,recorderProgress=null,reviewRevision=s.successor_revision??(s.scoring_sha||s.development?0:null);
 if(s.held)status="under_review";
 else if(s.accepted)status="unconfirmed_result";
 else if(s.successor_revision!=null||s.scoring_sha){
  const rev=s.successor_revision!=null?s.successor_evidence:s.scoring_evidence;
  if(s.status!=="closed"||rev!==s.evidence_revision)status="stale_evidence";
  else if(s.successor_revision!=null&&s.successor_kind!=="scoring")status="unsupported_review";
  else{
   let preview;
   if(s.successor_revision!=null){
    const v=await readActiveScrimReviewSuccessor(db,bucket,a);
    if(v?.status!=="reviewed_candidate"||v.kind!=="scoring"||v.revision!==s.successor_revision||v.resultSha256!==s.successor_sha)fail("scrim_card_context_changed");
    preview=v.result.preview.candidate;
   }else{
    const row=await db.prepare("SELECT * FROM scrim_scoring_reviews WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.scrimId).first();
    if(!row||row.result_sha256!==s.scoring_sha)fail("scrim_card_context_changed");
    const v=await readStoredReview(db,bucket,a,row);
    if(v.status!=="reviewed_candidate")fail("scrim_card_context_changed");
    preview=v.result.preview;
   }
   const frozen=await readFrozenScrimPlan(db,a);
   if(!frozen||frozen.sha256!==s.plan_sha256||preview?.plan?.sha256!==frozen.sha256||preview.leagueId!==a.leagueId||preview.scrimId!==a.scrimId||preview.seasonId!==s.season_id||preview.queueKey!==s.queue_key||preview.policy!==s.policy||preview.evidenceRevision!==s.evidence_revision||JSON.stringify(frozen.plan.participants.map(p=>p.tmidNumber).sort((x,y)=>x-y))!==JSON.stringify(ids)||!ids.includes(a.tmidNumber))fail("scrim_card_context_changed");
   performance=projectScrimCandidate(preview.candidate,frozen.plan);status="reviewed_candidate";
  }
 }else if(s.development)status="unsupported_review";
 else if(s.status==="closed"&&s.policy==="development"&&s.plan_sha256&&bucket){
  // Development-only on-demand projection. Never introduce unreviewed
  // competitive statistics or an alternate economy source.
  const report=await readScrimReconciliation(db,bucket,{leagueId:a.leagueId,scrimId:a.scrimId});
  if(report.evidenceRevision!==s.evidence_revision||report.frozenPlan?.sha256!==s.plan_sha256||
   report.findings.some(f=>f.code==="scrim_reconciliation_inputs_changed"))fail("scrim_card_context_changed");
  if(report.recorderComparison){
   const c=report.recorderComparison;
   recorderProgress={state:c.status,competitiveCreditConfirmed:false};
   if(c.status==="observational_agreement"&&c.scoringVerified===false&&c.competitiveCreditAllowed===false&&c.candidate){
    const frozen=await readFrozenScrimPlan(db,a);
    if(!frozen||frozen.sha256!==s.plan_sha256||JSON.stringify(frozen.plan.participants.map(p=>p.tmidNumber).sort((x,y)=>x-y))!==JSON.stringify(ids)||!ids.includes(a.tmidNumber))fail("scrim_card_context_changed");
    // The shared projector exposes sums of individual awards, not native winners.
    const projected=projectScrimCandidate(c.candidate,frozen.plan);
    const {outcome,...individualAwards}=projected;
    performance=individualAwards;status="development_observations";
   }else status="development_review_required";
  }
 }
 if(JSON.stringify(s)!==JSON.stringify(await state(db,a))||JSON.stringify(ids)!==JSON.stringify(await registry(db,a))||g!==await generation(db,a.leagueId)||!await identity(db,a))fail("scrim_card_context_changed");
 return {schema:"zenith.scrim-performance-card.v1",sessionId:a.scrimId,seasonId:s.season_id,queueKey:s.queue_key,sessionStatus:s.status,state:status,evidenceRevision:s.evidence_revision,reviewRevision,performance,...(recorderProgress?{recorderProgress}:{}),scoringVerified:false,competitiveCreditConfirmed:false};
}
