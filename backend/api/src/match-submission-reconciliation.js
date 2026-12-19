import {isObservationOnly} from "./recorder-journal-parser.js";
// Compare independently credited recordings without mutating or discarding any receipt.
const key=v=>String(v??"").trim();
const identity=p=>key(p.wsid)||key(p.login)||key(p.name).toLowerCase();
const scalar=v=>v==null?null:v;
export const verificationStatus=findings=>findings.some(f=>f.severity==="block")?"blocked":findings.some(f=>f.severity==="review")?"review":"pass";
export const scoringEvidenceFingerprint=parsed=>JSON.stringify((parsed?.maps??[]).map(m=>({
 uid:m.uid??null,
 rounds:(m.rounds??[]).filter(r=>r.kind==="scoring").map(r=>({
  players:(r.players??[]).map(p=>({id:identity(p),team:scalar(p.team),finished:p.finished===true,dnf:scalar(p.dnf),
   finishTimeMs:scalar(p.finishTimeMs),points:scalar(p.roundPoints),cumulativePoints:scalar(p.cumulativePoints),
   cp:p.checkpointTimes??[],respawns:scalar(p.respawns),respawnTimes:scalar(p.respawnTimes)
  })).sort((a,b)=>a.id.localeCompare(b.id)||JSON.stringify(a).localeCompare(JSON.stringify(b)))
 })),
 podium:m.finalTeamScores??null,
 podiumPlayers:(m.finalPodium??[]).filter(p=>identity(p)).map(p=>({id:identity(p),team:scalar(p.team),points:scalar(p.points)})).sort((a,b)=>a.id.localeCompare(b.id)||JSON.stringify(a).localeCompare(JSON.stringify(b)))
})));
export function reconcileMatchSubmissions(submissions,homeTeamKey,awayTeamKey){
 if(!Array.isArray(submissions))throw new TypeError("invalid_submissions");
 const findings=[],receipts=[],credited=new Map(),comparable=[],seen=new Set();
 const add=(code,severity,details={})=>findings.push({code,severity,...details});
 for(const s of submissions){
  const id=key(s.submissionId),team=key(s.submittingFranchiseKey),actor=key(s.actorId);
  receipts.push({submissionId:id,team,contentSha256:s.contentSha256??null,timingStatus:s.timingStatus??null,integrity:s.integrity??null});
  if(!id||seen.has(id)){add("invalid_submission_receipt","block",{submissionId:id});continue;}seen.add(id);
  if(s.timingStatus==="late")add("late_submission","info",{submissionId:id});
  const authorized=s.provenanceVersion===1&&!!actor&&(team===homeTeamKey||team===awayTeamKey);
  const usable=s.archived===true&&s.status==="parsed"&&Array.isArray(s.parsed?.maps)&&s.parsed.maps.length>0;
  if(usable&&isObservationOnly(s.parsed)){
   add("recorder_observation_only",authorized?"review":"info",{submissionId:id,team:team||null});
   continue; // retained for review, not comparable scoring evidence or quorum
  }
  if(!authorized){
   add(s.provenanceVersion!==1?"legacy_provenance_unverified":!team?"uncredited_submission":!actor?"missing_authenticated_submitter":"unexpected_submitting_team","info",{submissionId:id,team:team||null});
   if(usable)comparable.push({s,authorized:false});
   else if(s.integrity==="corrupt")add("uncredited_evidence_integrity_failure","review",{submissionId:id});
   continue;
  }
  if(!usable){
   add(s.archived!==true?"submission_evidence_not_archived":"submission_not_parsed",["received","archived","parsing"].includes(s.status)&&s.integrity!=="corrupt"?"info":"review",{submissionId:id,team});
   continue;
  }
  comparable.push({s,authorized:true});
  const group=credited.get(team)??[];group.push(s);credited.set(team,group);
 }
 const missing=[homeTeamKey,awayTeamKey].filter(team=>!credited.get(team)?.length);
 if(missing.length)add("independent_submission_quorum_missing","block",{missingTeams:missing});
 const home=credited.get(homeTeamKey)??[],away=credited.get(awayTeamKey)??[];
 if(home.length&&away.length&&!home.some(h=>away.some(a=>key(h.actorId)!==key(a.actorId))))add("distinct_authenticated_submitters_required","block");
 const groups=new Map();
 for(const {s,authorized} of comparable){
  const f=scoringEvidenceFingerprint(s.parsed),g=groups.get(f)??{members:[],credited:false};
  g.members.push({team:key(s.submittingFranchiseKey),submissionId:key(s.submissionId)});g.credited||=authorized;groups.set(f,g);
 }
 const compared=[...groups.values()];
 if(compared.filter(g=>g.credited).length>1)add("parsed_replay_disagreement","block",{groups:compared.map(g=>g.members)});
 else if(compared.length>1&&compared.some(g=>g.credited))add("uncredited_replay_disagreement","review",{groups:compared.map(g=>g.members)});
 return {schema:"zenith.reconciliation.v2",status:verificationStatus(findings),findings,receipts,creditedTeams:[...credited.keys()],creditedSubmissionIds:[...credited.values()].flat().map(s=>s.submissionId)};
}
