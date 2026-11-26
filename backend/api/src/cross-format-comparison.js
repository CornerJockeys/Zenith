// Shadow comparison, never an authorization to publish or satisfy quorum.
// Source adapters preserve unknowns and normalize the legacy pre-award score convention.
import {auditLegacyRoundContext} from "./round-context-classifier.js";
import {parseRecorderJournal} from "./recorder-journal-parser.js";
const n=v=>Number.isSafeInteger(v)&&v>=0;
const pos=v=>n(v)&&v>0;
const id=v=>typeof v==="string"&&v.trim()?v.trim():null;
const number=v=>n(v)?v:null;
const times=v=>Array.isArray(v)&&v.length&&v.every(n)?v.slice():null;
const identity=p=>({accountId:id(p.wsid??p.accountId),login:id(p.login)});
const aliasKeys=p=>[p.accountId&&"account:"+p.accountId,p.login&&"login:"+p.login].filter(Boolean);
const validPair=(a,b)=>!(a.accountId&&b.accountId&&a.accountId!==b.accountId)&&!(a.login&&b.login&&a.login!==b.login);
function legacyIdentityIndex(map){
 const index=new Map(),ambiguous=new Set();
 for(const r of map.rounds??[]){
  const seen=new Set();
  for(const p of r.players??[]){
   const name=id(p.name);if(!name)continue;
   if(seen.has(name))ambiguous.add(name);seen.add(name);
   const current=identity(p),old=index.get(name)??{accountId:null,login:null};
   if(!validPair(old,current))ambiguous.add(name);
   index.set(name,{accountId:old.accountId??current.accountId,login:old.login??current.login});
  }
 }
 return {index,ambiguous};
}
export function normalizeLegacyComparison(raw){
 const audited=auditLegacyRoundContext(raw);
 return {schema:"zenith.comparison-view.v1",source:"legacy",official:false,complete:null,
  maps:raw.maps.map((map,i)=>{
   const {index,ambiguous}=legacyIdentityIndex(map);
   const candidates=audited[i].rounds;
   const rounds=candidates.filter(r=>r.kind==="scoring_candidate").map(r=>{
    const row=map.rounds[r.roundIndex],next=map.rounds[r.roundIndex+1];
    const nextByName=new Map(next.players.map(p=>[id(p.name),p]));
    // A feed row alone is not a participant. Explicit progress or points is positive evidence.
    const players=row.players.filter(p=>p.finished===true||pos(p.roundPoints)||pos(p.nbRespawns)||
     (Array.isArray(p.cpTimes)&&p.cpTimes.some(pos))).map(p=>{
      const name=id(p.name),stable=name&&!ambiguous.has(name)?index.get(name):null;
      const after=nextByName.get(name);
      return {...(stable??{accountId:null,login:null}),name,identityAmbiguous:!stable||!aliasKeys(stable).length,
       teamNumber:number(p.team),outcome:p.finished===true&&p.dnf!==true?"finish_reported":
        p.dnf===true&&p.finished===false?"dnf_reported":"unknown",
       // bestTime is a personal/map best, not a verified current-run finish time.
       finishTimeMs:null,reportedBestTimeMs:pos(p.bestTime)?p.bestTime:null,
       checkpointTimes:times(p.cpTimes),roundPoints:number(p.roundPoints),pointsBefore:number(p.points),
       cumulativePoints:n(after?.points)&&n(p.points)&&n(p.roundPoints)&&after.points===p.points+p.roundPoints?after.points:null,
       respawnRequests:number(p.nbRespawns),respawnTimesMs:Array.isArray(p.respawnTimes)&&p.respawnTimes.every(n)?p.respawnTimes:null};
    });
    return {sourceRoundIndex:r.roundIndex,players};
   });
   const podiums=map.rounds.filter(r=>r.isOnPodium===true);
   return {uid:id(map.uid),mapIndex:i,rounds,context:candidates.map(r=>({sourceRoundIndex:r.roundIndex,kind:r.kind})),
    reportedPodium:podiums.length===1?{teamScores:times(podiums[0].teamScores)}:null};
  })};
}
export function normalizeRecorderComparison(raw){
 const parsed=parseRecorderJournal(raw);
 return {schema:"zenith.comparison-view.v1",source:"recorder",official:false,complete:parsed.complete,
  maps:parsed.maps.map((map,i)=>({uid:id(map.uid),mapIndex:i,
   context:map.rounds.map(r=>({sourceRoundIndex:r.roundIndex,kind:r.classification.kind})),
   rounds:map.rounds.filter(r=>r.classification.kind==="scoring_candidate").map(r=>({
    sourceRoundIndex:r.roundIndex,players:r.reconstruction.players.filter(p=>p.participation==="observed"||p.finishObservationCount>0).map(p=>({
     ...identity(p),name:p.name,identityAmbiguous:!aliasKeys(identity(p)).length||p.reasons.includes("identity_alias_collision"),
     teamNumber:number(p.teamNumber),outcome:p.outcome,finishTimeMs:pos(p.finishTimeMs)?p.finishTimeMs:null,
     checkpointTimes:times(p.checkpointTimes),roundPoints:number(p.roundPoints),pointsBefore:number(p.pointsBefore),
     cumulativePoints:number(p.cumulativePoints),respawnRequests:number(p.respawnRequests),
     respawnTimesMs:Array.isArray(p.respawnTimesMs)&&p.respawnTimesMs.every(n)?p.respawnTimesMs:null
    }))})),
   reportedPodium:map.reconstruction.reportedPodium?{teamScores:times(map.reconstruction.reportedPodium.reportedClanScores)}:null
  }))};
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function buildAliases(players){
 const aliases=new Map(),duplicates=new Set();
 for(const [i,p] of players.entries())for(const k of aliasKeys(p)){
  if(aliases.has(k))duplicates.add(k);else aliases.set(k,i);
 }
 return {aliases,duplicates};
}
// Only compare scoring-candidate ordinals when map identity and candidate count agree,
// with no unresolved/interrupted rounds anywhere in either map. Never guess alignment.
export function compareCrossFormatViews(legacy,recorder,{maxFindings=100}={}){
 if(legacy?.source!=="legacy"||recorder?.source!=="recorder"||
 legacy.schema!=="zenith.comparison-view.v1"||recorder.schema!=="zenith.comparison-view.v1")
  throw new TypeError("invalid_comparison_views");
 if(!Number.isSafeInteger(maxFindings)||maxFindings<1||maxFindings>500)throw new TypeError("invalid_comparison_limit");
 const findings=[],coverage={mapsCompared:0,roundsCompared:0,playersMatched:0,fieldsAgreed:0,fieldsDisagreed:0,fieldsUnknown:0};
 let totalFindings=0,hasConflict=false,hasUnknown=false;
 function add(code,status,details={}){
  if(status==="disagreement")hasConflict=true;else if(status==="insufficient")hasUnknown=true;
  totalFindings++;if(findings.length<maxFindings)findings.push({code,status,...details});
 }
 if(recorder.complete!==true)add("recording_not_finalized","insufficient");
 if(!legacy.maps.length||!recorder.maps.length)add("maps_missing","insufficient");
 if(legacy.maps.length!==recorder.maps.length)add("map_count_differs","insufficient",{legacy:legacy.maps.length,recorder:recorder.maps.length});
 const aligned=legacy.maps.length===recorder.maps.length&&legacy.maps.every((m,i)=>m.uid&&m.uid===recorder.maps[i]?.uid);
 if(!aligned)add("map_order_or_identity_unconfirmed","insufficient");
 if(aligned)for(const [mapIndex,a] of legacy.maps.entries()){
  const b=recorder.maps[mapIndex];
  const ctx={mapIndex,uid:a.uid};
  if(a.context.some(r=>!["scoring_candidate","opening_zero_award_candidate","podium_observation"].includes(r.kind))||
   b.context.some(r=>!["scoring_candidate","warmup_candidate"].includes(r.kind))||
   a.rounds.length!==b.rounds.length||!a.rounds.length){
   add("round_alignment_unconfirmed","insufficient",{...ctx,legacyRounds:a.rounds.length,recorderRounds:b.rounds.length});continue;
  }
  coverage.mapsCompared++;
  // Opening zero-award rounds are not confirmed warmups. Compare candidates conditionally.
  if(a.context.some(r=>r.kind==="opening_zero_award_candidate"))add("legacy_warmup_unconfirmed","insufficient",ctx);
  for(const [ordinal,l] of a.rounds.entries()){
   const r=b.rounds[ordinal],location={...ctx,scoringOrdinal:ordinal,legacyRoundIndex:l.sourceRoundIndex,recorderRoundIndex:r.sourceRoundIndex};
   coverage.roundsCompared++;
   const left=buildAliases(l.players),right=buildAliases(r.players),matched=new Set();
   for(const p of l.players){
    const keys=aliasKeys(p),candidates=new Set(keys.filter(k=>right.aliases.has(k)).map(k=>right.aliases.get(k)));
    if(p.identityAmbiguous||!keys.length||keys.some(k=>left.duplicates.has(k)||right.duplicates.has(k))||candidates.size!==1){
     add("player_identity_unconfirmed","insufficient",{...location,identity:p.accountId??p.login??null});continue;
    }
    const i=[...candidates][0],q=r.players[i];
    if(q.identityAmbiguous||matched.has(i)||aliasKeys(q).some(k=>left.duplicates.has(k)||right.duplicates.has(k))||!validPair(p,q)){
     add("player_identity_conflict","insufficient",{...location,identity:p.accountId??p.login});continue;
    }
    matched.add(i);coverage.playersMatched++;
    const player={...location,identity:p.accountId??q.accountId??p.login??q.login};
    for(const field of ["teamNumber","roundPoints","pointsBefore","cumulativePoints","checkpointTimes","respawnRequests","respawnTimesMs"]){
     // Team numbering and checkpoint/respawn semantics require live confirmation; record differences, not official findings.
     const x=p[field],y=q[field];
     if(x==null||y==null){coverage.fieldsUnknown++;add("field_unconfirmed","insufficient",{...player,field});}
     else if(same(x,y))coverage.fieldsAgreed++;
     else{coverage.fieldsDisagreed++;add("observed_field_difference","disagreement",{...player,field,legacy:x,recorder:y});}
    }
    if(p.outcome==="finish_reported"&&q.outcome==="finish_observed")coverage.fieldsAgreed++;
    else{coverage.fieldsUnknown++;add("outcome_unconfirmed","insufficient",{...player,legacy:p.outcome,recorder:q.outcome});}
    // Never compare map best with current-run finish. CP arrays are compared separately.
    coverage.fieldsUnknown++;add("current_run_finish_time_unconfirmed","insufficient",player);
   }
   if(matched.size!==r.players.length||matched.size!==l.players.length)add("participant_coverage_incomplete","insufficient",{...location,matched:matched.size,legacy:l.players.length,recorder:r.players.length});
  }
  const x=a.reportedPodium?.teamScores,y=b.reportedPodium?.teamScores;
  if(x==null||y==null)add("podium_scores_unconfirmed","insufficient",ctx);
  else if(!same(x,y))add("reported_podium_scores_differ","disagreement",{...ctx,legacy:x,recorder:y});
  else coverage.fieldsAgreed++;
 }
 if(!coverage.playersMatched)add("no_matched_player_evidence","insufficient");
 return {schema:"zenith.cross-format-diagnostic.v1",official:false,publicationReady:false,
  status:hasConflict?"observed_disagreement":hasUnknown?"insufficient_evidence":"observed_agreement",
  coverage,findings,totalFindings,findingsTruncated:totalFindings>findings.length};
}
export function compareCrossFormatEvidence(legacyRaw,recorderRaw,options){
 return compareCrossFormatViews(normalizeLegacyComparison(legacyRaw),normalizeRecorderComparison(recorderRaw),options);
}
