import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectRecorderScrimCandidate} from '../backend/api/src/recorder-scrim-candidate.js';
import {compareRecorderScrimCandidates} from '../backend/api/src/recorder-scrim-comparison.js';
import {buildFfaObservationReviewPreview,checkFfaObservationReviewCurrency,readFfaObservationReview} from '../backend/api/src/scrim-ffa-observation-review.js';
const hash='a'.repeat(64),other='b'.repeat(64);
const plan={sidePolicyVersion:'ffa-slot-order-v1',participants:[1,2,3,4].map((tmidNumber,i)=>({tmidNumber,side:'ABCD'[i],accountId:'account'+tmidNumber})),maps:[{uid:'map',key:'map',order:1}]};
const validity={planSha256:hash,revision:1,rules:{enabled:true,teamSize:1,mapCount:1,minScoringRoundsPerMap:1,ratingAllowed:false,eligibilityPoints:0},scoring:{method:'ffa_map_placement_v1',dnfTreatment:'zero_only',dnfPenaltyMs:120000,tieTreatment:'average_time_then_review',minimumFinishesPerMap:1}};
const parsed={format:'zenith.recorder-journal.observations.v3',complete:true,maps:[{uid:'map',rounds:[{roundIndex:0,endSequence:30,classification:{kind:'scoring_candidate',official:false},reconstruction:{official:false,players:plan.participants.map((p,i)=>({accountId:p.accountId,participation:'observed',outcome:'finish_observed',finishTimeMs:1000+i,teamNumber:0,pointsBefore:0,roundPoints:4-i,cumulativePoints:4-i,reasons:[]}))}}],podiumObservations:[{sequence:31,reportedClanScores:null}]}],warnings:[],unassociatedFinishes:[]};
const receipt=(id,n,h,c)=>({receiptId:id,tmidNumber:n,rawSha256:h,parsedSha256:h,integrity:'verified',comparison:'observation_only',recorderCandidate:c});
const compare=(receipts)=>compareRecorderScrimCandidates(receipts,plan,{coverageComplete:true,contextConfirmed:true});
const args={leagueId:'Z',scrimId:'s',actorTmidNumber:5};
test('individual slots need no native team partition; no clan podium scores are invented',()=>{
 const c=inspectRecorderScrimCandidate(parsed,plan,validity);
 assert.equal(c.status,'calculated_observation',JSON.stringify(c.findings));
 assert.deepEqual(c.candidate.finishOrder.map(p=>p.tmidNumber),[1,2,3,4]);
 assert.equal(c.nativePodiumObservations[0].reportedClanScores,null);
 assert.equal(c.scoringVerified,false);
 const e=structuredClone(parsed);e.maps[0].rounds[0].reconstruction.players[3].outcome='elimination_observed';
 assert.equal(inspectRecorderScrimCandidate(e,plan,validity).status,'review');
});
test('distinct participants must agree on all facts, and independent reviewer cannot be a racer',()=>{
 const c=inspectRecorderScrimCandidate(parsed,plan,validity),receipts=[receipt('r1',1,hash,c),receipt('r4',4,other,c)];
 const comparison=compare(receipts);assert.equal(comparison.status,'observational_agreement');
 assert.equal(compare([receipt('r1',1,hash,c),receipt('r4',4,hash,c)]).status,'review');
 const changed=structuredClone(parsed);changed.maps[0].rounds[0].reconstruction.players[3].finishTimeMs++;
 assert.equal(compare([receipts[0],receipt('r4',4,other,inspectRecorderScrimCandidate(changed,plan,validity))]).status,'review');
 const report={policy:'development',sessionStatus:'closed',coverageComplete:true,frozenPlan:{...plan,sha256:hash},activation:{planSha256:hash},validityPolicy:validity,recorderComparison:comparison,receipts,findings:[],seasonId:'s1',queueKey:'development',evidenceRevision:1};
 const p=buildFfaObservationReviewPreview(report,args);assert.equal(p.reviewReady,true,JSON.stringify(p.blockers));assert.equal(p.acceptanceReady,false);assert.equal(p.competitiveCreditAllowed,false);
 assert.ok(p.preview.authorityBlockers.includes('scrim_room_identity_unconfirmed'));
 assert.equal(buildFfaObservationReviewPreview(report,{...args,actorTmidNumber:4}).reviewReady,false);
 assert.equal(buildFfaObservationReviewPreview({...report,policy:'competitive'},args).reviewReady,false);
 assert.equal(buildFfaObservationReviewPreview({...report,findings:[{severity:'block',code:'recording_server_login_mismatch'}]},args).reviewReady,false);
});

test('stored review remains current only while the original evidence and context still agree',async()=>{
 const c=inspectRecorderScrimCandidate(parsed,plan,validity),receipts=[receipt('r1',1,hash,c),receipt('r4',4,other,c)];
 const report={policy:'development',sessionStatus:'closed',coverageComplete:true,frozenPlan:{...plan,sha256:hash},activation:{planSha256:hash},validityPolicy:validity,recorderComparison:compare(receipts),receipts,findings:[],seasonId:'s1',queueKey:'development',evidenceRevision:1};
 const original=buildFfaObservationReviewPreview(report,args);
 assert.equal(original.reviewReady,true);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(original.preview)))),b=>b.toString(16).padStart(2,'0')).join('');
 const check=r=>checkFfaObservationReviewCurrency(r,original.preview,digest);
 assert.equal(await check(structuredClone(report)),'reviewed_observation');
 for(const changes of [
  {expectedRoom:{serverLogin:'later-room',authority:'reported_only'}},
  {validityPolicy:{...validity,revision:2}},
  {findings:[{severity:'block',code:'scrim_raw_missing',receiptId:'r1'}]},
  {receipts:[{...receipts[0],integrity:'unconfirmed'},receipts[1]]},
  {recorderComparison:{...report.recorderComparison,status:'review'}},
  {coverageComplete:false},
  {activation:{planSha256:hash,startedAt:30}},
  {evidenceRevision:2},
  {policy:'competitive'},
 ])assert.equal(await check({...report,...changes}),'stale_context',JSON.stringify(changes));
 assert.equal(await checkFfaObservationReviewCurrency(report,original.preview,other),'stale_context');
 assert.equal(original.acceptanceReady,false);
 assert.equal(original.competitiveCreditAllowed,false);
});

test('actual stored review reader refuses current status when evidence is missing without a revision bump',async()=>{
 const c=inspectRecorderScrimCandidate(parsed,plan,validity),receipts=[receipt('r1',1,hash,c),receipt('r4',4,other,c)];
 const report={policy:'development',sessionStatus:'closed',coverageComplete:true,frozenPlan:{...plan,sha256:hash},activation:{planSha256:hash},validityPolicy:validity,recorderComparison:compare(receipts),receipts,findings:[],seasonId:'s1',queueKey:'development',evidenceRevision:1};
 const p=buildFfaObservationReviewPreview(report,args).preview;
 const bytes=x=>new TextEncoder().encode(JSON.stringify(x));
 const digest=async b=>Buffer.from(await crypto.subtle.digest('SHA-256',b)).toString('hex');
 const previewHash=await digest(bytes(p));
 const value={schema:'zenith.scrim-ffa-reviewed-observation.v1',preview:p,previewHash,reason:'reviewed',attestIndependentReview:true,attestNoCredit:true,scoringVerified:false,acceptanceReady:false,competitiveCreditAllowed:false};
 const artifact=bytes(value),resultHash=await digest(artifact);
 const r={result_object_key:'leagues/Z/seasons/s1/scrims/s/published/ffa-observation-review-1/'+resultHash+'.json',result_sha256:resultHash,evidence_revision:1,actor_tmid_number:5,plan_sha256:hash,validity_revision:1,preview_sha256:previewHash,receipts_json:JSON.stringify(p.receipts),reason:'reviewed',recorded_at:100};
 let current={season_id:'s1',queue_key:'development',policy:'development',status:'closed',closed_at:80,evidence_revision:1},hold=false,reconciliations=0;
 const db={prepare:sql=>({bind:()=>({
  first:async()=>{
   if(sql.includes('FROM league_admins'))return {ok:1};
   if(sql.includes('FROM scrim_ffa_observation_reviews'))return r;
   if(sql.includes('FROM scrim_intake_sessions'))return {...current};
   if(sql.includes('FROM current_competition_correction_holds'))return hold?{held:1}:null;
   return null;
  },
  all:async()=>{
   if(sql.includes('FROM scrim_recording_receipts'))reconciliations++;
   return {results:[]};
  }
 })})};
 const bucket={get:async k=>{assert.equal(k,r.result_object_key);return {arrayBuffer:async()=>artifact}}};
 const read=()=>readFfaObservationReview(db,bucket,{...args,actorTmidNumber:6});
 const result=await read();
 assert.equal(result.status,'stale_context');assert.equal(result.competitiveCreditAllowed,false);
 assert.equal(result.resultSha256,resultHash);assert.equal(result.result.preview.actorTmidNumber,5);
 assert.ok(reconciliations>0);
 const before=reconciliations;
 hold=true;assert.equal((await read()).status,'held');
 hold=false;current={...current,evidence_revision:2};assert.equal((await read()).status,'stale_evidence');
 assert.equal(reconciliations,before);
});
