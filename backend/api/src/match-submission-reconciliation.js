// Cross-check independent team recordings. Compare factual race outcomes, not
// JSON byte identity or telemetry arrays, which may differ between clients.
const str = value => String(value ?? "").trim();
const norm = value => str(value).toLowerCase();
const present = value => value !== undefined && value !== null && value !== "";
const issue = (code, severity, details = {}) => ({code, severity, ...details});
const evidence = value => present(value) && Number.isFinite(Number(value));
const scoringRounds = map => (map?.rounds ?? []).filter(round => round?.kind === "scoring");
const identity = player => str(player?.accountId || player?.login || player?.name);
function samePlayer(a, b) {
  if (present(a.accountId) && present(b.accountId)) return norm(a.accountId) === norm(b.accountId);
  if (present(a.login) && present(b.login)) return norm(a.login) === norm(b.login);
  return Boolean(norm(a.name) && norm(a.name) === norm(b.name));
}
function compareScalar(findings, a, b, field, path, {optional = false, severity = "block"} = {}) {
  const av = a?.[field], bv = b?.[field];
  if (!present(av) || !present(bv)) {
    if (!optional) findings.push(issue("result_evidence_missing", "review", {path, field, missingFrom: [
      ...(!present(av) ? ["first"] : []), ...(!present(bv) ? ["second"] : []),
    ]}));
    return;
  }
  if (av !== bv) findings.push(issue("result_value_disagreement", severity, {path, field, first:av, second:bv}));
}
function comparePlayers(findings, left, right, path) {
  if (!Array.isArray(left) || !Array.isArray(right) || !left.length || !right.length) {
    findings.push(issue("scoring_round_participants_missing", "block", {path})); return;
  }
  const used = new Set();
  for (const a of left) {
    const matches = right.map((b, index) => ({b, index})).filter(({b}) => samePlayer(a, b) && present(identity(b)));
    if (!identity(a) || matches.length !== 1 || used.has(matches[0].index)) {
      findings.push(issue("participant_identity_disagreement", "block", {path, player:identity(a), matches:matches.length}));continue;
    }
    const {b, index} = matches[0];used.add(index);
    const at = path + "/player:" + encodeURIComponent(identity(a));
    for (const field of ["finished", "dnf", "roundPoints", "cumulativePoints"]) {
      compareScalar(findings,a,b,field,at);
    }
    // The parser explicitly records whether raw point fields existed; a
    // default zero must never masquerade as independently observed score data.
    for (const field of ["roundPointsRecorded","cumulativePointsRecorded"]) {
      if (a[field] === false || b[field] === false)
        findings.push(issue("source_score_field_missing","review",{path:at,field}));
    }
    if (a.finished === true || b.finished === true) {
      compareScalar(findings,a,b,"finishPosition",at);
      compareScalar(findings,a,b,"finishTimeMs",at);
      compareScalar(findings,a,b,"finishPositionTied",at,{optional:true});
    }
    if (present(a.team) && present(b.team) && norm(a.team) !== norm(b.team))
      findings.push(issue("team_assignment_disagreement","block",{path:at,first:a.team,second:b.team}));
    // Optional per-client timing observations are supporting evidence. A
    // disagreement requires a human check, without claiming forged outcomes.
    if (Array.isArray(a.checkpointTimes) && a.checkpointTimes.length &&
        Array.isArray(b.checkpointTimes) && b.checkpointTimes.length &&
        JSON.stringify(a.checkpointTimes) !== JSON.stringify(b.checkpointTimes))
      findings.push(issue("checkpoint_evidence_disagreement","review",{path:at}));
    if (evidence(a.respawns) && evidence(b.respawns) && Number(a.respawns)!==Number(b.respawns))
      findings.push(issue("respawn_count_disagreement","review",{path:at,first:a.respawns,second:b.respawns}));
  }
  if (used.size !== right.length)
    findings.push(issue("participant_set_disagreement","block",{path,first:left.length,second:right.length,matched:used.size}));
}
export function compareParsedMatchEvidence(left, right) {
  const findings=[];
  if (!Array.isArray(left?.maps) || !Array.isArray(right?.maps) || !left.maps.length || !right.maps.length)
    return [issue("empty_or_invalid_match_evidence","block")];
  if (present(left.gameMode) && present(right.gameMode) && norm(left.gameMode)!==norm(right.gameMode))
    findings.push(issue("game_mode_disagreement","block",{first:left.gameMode,second:right.gameMode}));
  if (left.maps.length!==right.maps.length)
    findings.push(issue("map_count_disagreement","block",{first:left.maps.length,second:right.maps.length}));
  for (let i=0;i<Math.max(left.maps.length,right.maps.length);i++){
    const a=left.maps[i],b=right.maps[i],path="map:"+i;
    if(!a||!b)continue;
    if (!str(a.uid)||!str(b.uid)) findings.push(issue("map_identity_missing","block",{path}));
    else if (str(a.uid)!==str(b.uid)) findings.push(issue("map_identity_disagreement","block",{path,first:a.uid,second:b.uid}));
    const ar=scoringRounds(a),br=scoringRounds(b);
    if (!ar.length || !br.length) findings.push(issue("scoring_rounds_missing","block",{path}));
    if (ar.length!==br.length) findings.push(issue("scoring_round_count_disagreement","block",{path,first:ar.length,second:br.length}));
    for(let j=0;j<Math.min(ar.length,br.length);j++)
      comparePlayers(findings,ar[j].players,br[j].players,path+"/scoring:"+j);
    if (a.finalTeamScores!=null && b.finalTeamScores!=null &&
        JSON.stringify(a.finalTeamScores)!==JSON.stringify(b.finalTeamScores))
      findings.push(issue("final_team_score_disagreement","block",{path,first:a.finalTeamScores,second:b.finalTeamScores}));
    // Podium evidence is optional (some recorders only report the last round),
    // but if both sources report it, final point totals must reconcile.
    if(Array.isArray(a.finalPodium)&&a.finalPodium.length&&Array.isArray(b.finalPodium)&&b.finalPodium.length){
      const stable = entries=>entries.map(p=>({id:norm(p.accountId||p.login||p.name),points:p.points??null}))
        .sort((x,y)=>x.id.localeCompare(y.id));
      if(JSON.stringify(stable(a.finalPodium))!==JSON.stringify(stable(b.finalPodium)))
        findings.push(issue("final_podium_disagreement","block",{path}));
    }
  }
  return findings;
}
export function reconcileMatchSubmissions(submissions,homeTeamKey,awayTeamKey) {
  if(!Array.isArray(submissions))throw new TypeError("invalid_submissions");
  const findings=[], receipts=[], credited=new Map();
  for(const s of submissions){
    const id=str(s?.submissionId),team=str(s?.submittingFranchiseKey);
    receipts.push({submissionId:id,team,contentSha256:s?.contentSha256??null});
    if(!id||!team){findings.push(issue("invalid_submission_receipt","block",{submissionId:id}));continue;}
    if(team!==homeTeamKey&&team!==awayTeamKey){findings.push(issue("unexpected_submitting_team","review",{submissionId:id,team}));continue;}
    if(s.archived===false){findings.push(issue("submission_evidence_not_archived","block",{submissionId:id,team}));continue;}
    if(s.status==="failed"){findings.push(issue("failed_submission_not_credited","block",{submissionId:id,team}));continue;}
    if(!s.parsed||!Array.isArray(s.parsed.maps)){findings.push(issue("submission_not_parsed","block",{submissionId:id,team}));continue;}
    const group=credited.get(team)??[];group.push(s);credited.set(team,group);
  }
  const missing=[homeTeamKey,awayTeamKey].filter(team=>!(credited.get(team)?.length));
  if(missing.length)findings.push(issue("independent_submission_quorum_missing","block",{missingTeams:missing}));
  const valid=[...credited.values()].flat();
  // Every valid upload remains evidence, including conflicting resubmissions.
  for(let i=1;i<valid.length;i++){
    const comparison=compareParsedMatchEvidence(valid[0].parsed,valid[i].parsed);
    findings.push(...comparison.map(f=>({...f,submissionIds:[valid[0].submissionId,valid[i].submissionId]})));
  }
  // Two teams uploading exactly the same file does not establish independent
  // capture. Retain both receipts but require a human provenance review.
  const byHash=new Map();
  for(const s of valid){
    const hash=norm(s.contentSha256);if(!hash)continue;
    const prior=byHash.get(hash)??[];prior.push(s);byHash.set(hash,prior);
  }
  for(const [hash,group] of byHash){
    if(new Set(group.map(s=>s.submittingFranchiseKey)).size>1)
      findings.push(issue("cross_team_identical_source_bytes","review",{contentSha256:hash,submissionIds:group.map(s=>s.submissionId)}));
  }
  const status=findings.some(f=>f.severity==="block")?"blocked":findings.length?"review":"pass";
  return {schema:"zenith.reconciliation.v2",status,findings,receipts,creditedTeams:[...credited.keys()]};
}
