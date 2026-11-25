// Compare two or more independently credited parsed recordings, without mutating them.
// A byte-identical hash is useful provenance, not evidence of independent team submission.
const key = v => String(v ?? "").trim();
const fingerprint = parsed => JSON.stringify((parsed?.maps ?? []).map(m => ({
  uid:m.uid??null,
  rounds:(m.rounds??[]).filter(r=>r.kind==="scoring").map(r=>({
    players:(r.players??[]).map(p=>({
      id:key(p.login)||key(p.name).toLowerCase(),finished:p.finished===true,
      points:Number(p.roundPoints??0),cp:p.checkpointTimes??[],
    })).sort((a,b)=>a.id.localeCompare(b.id)),
  })),
  podium:m.finalTeamScores??null,
})));
export function reconcileMatchSubmissions(submissions,homeTeamKey,awayTeamKey) {
  if(!Array.isArray(submissions))throw new TypeError("invalid_submissions");
  const findings=[];
  const receipts=[];
  const credited=new Map();
  const comparable=[];
  for(const s of submissions){
    const id=key(s.submissionId),team=key(s.submittingFranchiseKey);
    receipts.push({submissionId:id,team,contentSha256:s.contentSha256??null});
    if(!id){findings.push({code:"invalid_submission_receipt",severity:"block",submissionId:id});continue;}
    if(s.timingStatus==="late")findings.push({code:"late_submission",severity:"review",submissionId:id});
    if(s.archived!==false&&Array.isArray(s.parsed?.maps))comparable.push(s);
    if(!team){findings.push({code:"uncredited_submission",severity:"review",submissionId:id});continue;}
    if(s.provenanceVersion===1&&!key(s.actorId)){findings.push({code:"missing_authenticated_submitter",severity:"block",submissionId:id});continue;}
    if(team!==homeTeamKey&&team!==awayTeamKey){findings.push({code:"unexpected_submitting_team",severity:"review",submissionId:id,team});continue;}
    if(s.archived===false){findings.push({code:"submission_evidence_not_archived",severity:"block",submissionId:id,team});continue;}
    if(!s.parsed||!Array.isArray(s.parsed.maps)){findings.push({code:"submission_not_parsed",severity:"block",submissionId:id,team});continue;}
    const group=credited.get(team)??[];group.push(s);credited.set(team,group);
  }
  const missing=[homeTeamKey,awayTeamKey].filter(team=>!(credited.get(team)?.length));
  if(missing.length)findings.push({code:"independent_submission_quorum_missing",severity:"block",missingTeams:missing});
  const homeActors=credited.get(homeTeamKey)??[],awayActors=credited.get(awayTeamKey)??[];
  if(homeActors.length&&awayActors.length&&!homeActors.some(h=>awayActors.some(a=>key(h.actorId)&&key(a.actorId)&&key(h.actorId)!==key(a.actorId))))
    findings.push({code:"distinct_authenticated_submitters_required",severity:"block"});
  const fingerprints=new Map();
  for(const s of comparable){
    const team=key(s.submittingFranchiseKey);
    const f=fingerprint(s.parsed);
    const existing=fingerprints.get(f)??[];existing.push({team,submissionId:key(s.submissionId)});fingerprints.set(f,existing);
  }
  if(fingerprints.size>1)findings.push({code:"parsed_replay_disagreement",severity:"block",groups:[...fingerprints.values()]});
  // Same-team submissions remain recorded individually, but do not constitute quorum.
  const status=findings.some(f=>f.severity==="block")?"blocked":findings.length?"review":"pass";
  return {schema:"zenith.reconciliation.v1",status,findings,receipts,creditedTeams:[...credited.keys()]};
}
