import {assembleScrimFragments} from "./scrim-fragment-assembly.js";
import {readReportedRoom} from "./room-assignment-history.js";
import {inspectRecordingRoom} from "./match-evidence-identity.js";
import {calculateScrimScoringCandidate} from "./scrim-scoring-candidate.js";
import {buildRawScrimRoundEvidence,summarizeRawScrimRoundEvidence} from "./scrim-round-evidence.js";
import {readBoundScrimValidity,inspectScrimValidity} from "./scrim-validity-policy.js";
import {readScrimActivation} from "./scrim-plan-activation.js";
import {readFrozenScrimPlan,inspectScrimPlanEvidence,isRoomRotationPlan} from "./scrim-frozen-plan.js";
import {rawReplayKey,MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
import {parseMatchEvidence} from "./match-export-parser.js";
import {isObservationOnly} from "./recorder-journal-parser.js";
import {inspectRecorderScrimCandidate} from "./recorder-scrim-candidate.js";
import {compareRecorderScrimCandidates} from "./recorder-scrim-comparison.js";
import {scoringEvidenceFingerprint} from "./match-submission-reconciliation.js";
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const MAX_RECEIPTS=32,MAX_DERIVED_BYTES=16*1024*1024,MAX_SESSION_RAW_BYTES=16*1024*1024;
const fail=x=>{throw Error(x)};
// Verify actual stored bytes, the canonical object scope, and the deterministic
// derivation from those bytes. Metadata or a parser status alone is not proof.
async function readEvidence(bucket,row,scope){
 const expected=rawReplayKey({...scope,sessionType:"SCRIM",sessionId:scope.scrimId,receiptId:row.receipt_id});
 if(row.raw_object_key!==expected||!sha(row.raw_sha256))fail("scrim_evidence_identity_mismatch");
 const object=await bucket.get(expected);
 if(!object)fail("scrim_raw_missing");
 if(!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_REPLAY_BYTES||object.size!==Number(row.raw_byte_length)||object.customMetadata?.receiptId!==row.receipt_id||object.customMetadata?.sha256!==row.raw_sha256)fail("scrim_raw_integrity_failure");
 const bytes=await object.arrayBuffer();
 if(bytes.byteLength!==object.size||await hash(bytes)!==row.raw_sha256)fail("scrim_raw_integrity_failure");
 const derivedKey=expected.replace(/\/raw\/[^/]+$/,"/parsed/"+encodeURIComponent(row.receipt_id)+"/"+row.parsed_sha256+".json");
 if(!sha(row.parsed_sha256)||row.parsed_object_key!==derivedKey)fail("scrim_derived_identity_mismatch");
 const derived=await bucket.get(derivedKey);
 if(!derived)fail("scrim_derived_missing");
 if(!Number.isSafeInteger(derived.size)||derived.size<1||derived.size>MAX_DERIVED_BYTES||derived.customMetadata?.sha256!==row.parsed_sha256)fail("scrim_derived_integrity_failure");
 const dbBytes=await derived.arrayBuffer();
 if(dbBytes.byteLength!==derived.size||await hash(dbBytes)!==row.parsed_sha256)fail("scrim_derived_integrity_failure");
 const decode=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
 let raw,stored,reparsed;
 try{raw=decode(bytes);stored=decode(dbBytes);reparsed={...parseMatchEvidence(raw),session_type:"SCRIM",session_id:scope.scrimId};}catch{fail("scrim_derivation_unconfirmed");}
 if(JSON.stringify(stored)!==JSON.stringify(reparsed))fail("scrim_derivation_unconfirmed");
 if(raw.sessionId!=null&&raw.sessionId!==scope.scrimId||raw.matchId!=null&&raw.matchId!==scope.scrimId||
   (raw.source==="zenith-recorder"&&(raw.events??[]).some(e=>e.kind==="room_context"&&(e.data?.requestedSessionId!=null&&e.data.requestedSessionId!==scope.scrimId||e.data?.sessionType!=null&&e.data.sessionType!=="scrims"))))fail("scrim_recording_session_mismatch");
 return {parsed:stored,raw};
}
// Diagnostic only. Deliberately do not assign a league franchise or infer
// rotating teams from client recordings. No acceptance or rating gate here.
export async function readScrimReconciliation(db,bucket,{leagueId,scrimId,scoringSelection=null}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_scrim_identity");
 if(!db||!bucket)fail("scrim_reconciliation_unavailable");
 const getSession=()=>db.prepare("SELECT season_id,queue_key,policy,status,created_at,closed_at,evidence_revision FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 const getParticipants=async()=>((await db.prepare("SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? ORDER BY tmid_number LIMIT 65").bind(leagueId,scrimId).all()).results??[]).map(x=>Number(x.tmid_number));
 const getReceipts=async()=>((await db.prepare("SELECT receipt_id,tmid_number,raw_object_key,raw_sha256,raw_byte_length,archived_at,status,parsed_object_key,parsed_sha256,received_at,error_code FROM scrim_recording_receipts WHERE league_id=? AND scrim_id=? ORDER BY received_at,receipt_id LIMIT ?").bind(leagueId,scrimId,MAX_RECEIPTS+1).all()).results??[]);
 const session=await getSession();if(!session)fail("scrim_not_found");
 const participants=await getParticipants(),rows=await getReceipts();
 const frozen=await readFrozenScrimPlan(db,{leagueId,scrimId});
 const plan=frozen?.plan??null;
 const expectedRoom=await readReportedRoom(db,{leagueId,sessionKind:"scrim",sessionId:scrimId});
 const activation=await readScrimActivation(db,{leagueId,scrimId});
 const validity=await readBoundScrimValidity(db,{leagueId,scrimId});
 const findings=[],receipts=[],groups=new Map(),actors=new Map(),scoringCandidates=[],structured=[];
 const add=(code,severity,details={})=>findings.push({code,severity,...details});
 if(session.status!=="closed")add("scrim_session_not_closed","block");
 if(participants.length<2||participants.length>64)add("scrim_participant_scope_unconfirmed","block");
 if(rows.length>MAX_RECEIPTS||rows.reduce((n,r)=>n+Number(r.raw_byte_length),0)>MAX_SESSION_RAW_BYTES)add("scrim_receipt_limit_exceeded","block");
 if(validity&&(!plan||validity.planSha256!==frozen.sha256||validity.seasonId!==session.season_id||validity.queueKey!==session.queue_key||validity.kind!==session.policy||validity.effectiveAt>plan.frozenAt))add("scrim_validity_binding_mismatch","block");
 if(plan&&(plan.seasonId!==session.season_id||plan.queueKey!==session.queue_key||plan.policy!==session.policy||plan.frozenAt!==session.created_at||JSON.stringify(plan.participants.map(p=>p.tmidNumber))!==JSON.stringify(participants)))add("scrim_frozen_plan_scope_mismatch","block");
 // Return bounded descriptors even when coverage is incomplete; do not silently
 // exclude additional receipts and call the subset a reconciled result.
 for(const row of findings.some(f=>f.code==="scrim_receipt_limit_exceeded")?[]:rows.slice(0,MAX_RECEIPTS)){
  const id=row.receipt_id,tmidNumber=Number(row.tmid_number);
  const receipt={receiptId:id,tmidNumber,rawSha256:row.raw_sha256,parsedSha256:row.parsed_sha256,status:row.status,integrity:"unverified",format:null,comparison:"unavailable"};
  receipts.push(receipt);
  if(!participants.includes(tmidNumber)){add("scrim_submitter_not_registered","block",{receiptId:id});continue;}
  if(row.status!=="parsed"||row.archived_at==null){add("scrim_receipt_not_ready",row.status==="review"?"review":"block",{receiptId:id});continue;}
  let parsed,raw;
  try{({parsed,raw}=await readEvidence(bucket,row,{leagueId,seasonId:session.season_id,scrimId}));}
  catch(error){
   const code=String(error?.message??"");
   if(!/^scrim_[a-z_]+$/.test(code))throw error;
   receipt.integrity="unconfirmed";add(code,"block",{receiptId:id});continue;
  }
  receipt.integrity="verified";receipt.format=parsed.format;
  if(expectedRoom){const checks=inspectRecordingRoom(raw,{sessionType:"scrims",match:{matchId:scrimId,seasonId:session.season_id},expectedRoom});receipt.roomComparison=checks.length?"unconfirmed":"observations_match";for(const finding of checks)findings.push({...finding,receiptId:id});}
  if(isObservationOnly(parsed)){
   receipt.comparison="observation_only";add("scrim_recorder_observation_only","review",{receiptId:id});
   // Shadow diagnostics must not enter legacy scoring review/quorum or economy.
   const diagnostic=inspectRecorderScrimCandidate(parsed,plan,validity);
   receipt.recorderCandidate={status:diagnostic.status,findings:diagnostic.findings,selection:diagnostic.selection,candidate:diagnostic.candidate,nativePodiumObservations:diagnostic.nativePodiumObservations,competitiveCreditAllowed:false,scoringVerified:false};
   continue;
  }
  structured.push({raw,parsed,receipt,row});
 }
 let fragmentAssembly=null;
 const processStructured=({raw,parsed,receipt,row})=>{
  const id=receipt.receiptId,tmidNumber=receipt.tmidNumber;
  if(scoringSelection!==null&&!isRoomRotationPlan(plan)&&validity?.scoring&&plan&&parsed.format==="zenith.match-export.v2"){
   try{const candidate=calculateScrimScoringCandidate(buildRawScrimRoundEvidence(raw,plan),validity,scoringSelection,plan);scoringCandidates.push({receiptId:id,tmidNumber,rawSha256:row.raw_sha256,candidate});}
   catch(error){if(!["invalid_scrim_round_selection","scrim_round_selection_unavailable"].includes(error?.message))throw error;scoringCandidates.push({receiptId:id,tmidNumber,rawSha256:row.raw_sha256,error:error.message});}
  }
  if(parsed.format!=="zenith.match-export.v2"||!Array.isArray(parsed.maps)||!parsed.maps.length||parsed.maps.some(m=>!m.uid||m.podiumCount!==1||!m.rounds?.some(r=>r.kind==="scoring"&&r.players?.length))){
   add("scrim_scoring_candidate_incomplete","review",{receiptId:id});return;
  }
  // The shared comparator is intentionally legacy diagnostic scoring evidence,
  // not a claim of authenticated racer identities, current-run finish times,
  // authoritative teams or a trusted final score.
  receipt.comparison="structured_candidate";
  if(plan){const checks=inspectScrimPlanEvidence(parsed,plan);receipt.planComparison=checks.length?"unconfirmed":isRoomRotationPlan(plan)?"matches_room_requirements":"matches_static_plan";for(const finding of checks)findings.push({...finding,receiptId:id});}
  if(validity&&plan&&!isRoomRotationPlan(plan))receipt.rawScoringEvidence=summarizeRawScrimRoundEvidence(buildRawScrimRoundEvidence(raw,plan));
  if(validity){const checks=inspectScrimValidity(parsed,validity);receipt.validityComparison=checks.length?"unconfirmed":"structural_match";for(const finding of checks)findings.push({...finding,receiptId:id});}
  const fingerprint=scoringEvidenceFingerprint(parsed),g=groups.get(fingerprint)??[];
  g.push({receiptId:id,tmidNumber,rawSha256:row.raw_sha256});groups.set(fingerprint,g);
  const seen=actors.get(tmidNumber)??new Set();seen.add(row.raw_sha256);actors.set(tmidNumber,seen);
 };
 const needsAssembly=isRoomRotationPlan(plan)||!!plan&&structured.some(({raw,parsed})=>parsed.format==="zenith.match-export.v2"&&
  (raw.maps.length!==plan.maps.length||parsed.maps.some(m=>m.podiumCount!==1)));
 if(!needsAssembly){for(const item of structured)processStructured(item);}
 else{
  const byActor=new Map();
  for(const item of structured){
   if(item.parsed.format!=="zenith.match-export.v2"){add("scrim_fragment_format_unavailable","review",{receiptId:item.receipt.receiptId});continue;}
   const actor=item.receipt.tmidNumber,group=byActor.get(actor)??[];group.push(item);byActor.set(actor,group);
   item.receipt.comparison="fragment";
  }
  fragmentAssembly=[];
  for(const [tmidNumber,items] of byActor){
   let assemblyPlan=plan;
   if(isRoomRotationPlan(plan)){
    const uids=[...new Set(items.flatMap(({raw})=>Array.isArray(raw.maps)?raw.maps.map(m=>m?.uid).filter(u=>typeof u==="string"&&u.length>0&&u.length<=120):[]))].sort();
    if(uids.length!==3){fragmentAssembly.push({tmidNumber,receiptIds:items.map(x=>x.receipt.receiptId),status:"review",code:"fragment_map_count_unconfirmed",maps:[]});add("fragment_map_count_unconfirmed","review",{tmidNumber});continue;}
    // UID order is for deterministic comparison only. Room map order is unknown.
    assemblyPlan={...plan,maps:uids.map(uid=>({uid}))};
   }
   const result=assembleScrimFragments(assemblyPlan,items.map(({raw})=>({raw})));
   const receiptIds=items.map(x=>x.receipt.receiptId);
   fragmentAssembly.push({tmidNumber,receiptIds,status:result.status,code:result.code,
    maps:result.export?.maps.map(m=>({uid:m.uid,roundCount:m.rounds.length}))??[]});
   if(!result.export){add(result.code,"review",{receiptIds});continue;}
   // Keep original receipts and their provenance. The combined digest is a
   // deterministic group identity and never represents an uploaded file hash.
   const hashes=[...new Set(items.map(x=>x.row.raw_sha256))].sort();
   const groupHash=await hash(new TextEncoder().encode(JSON.stringify(hashes)));
   const raw=result.export,parsed={...parseMatchEvidence(raw,isRoomRotationPlan(plan)?{expectedParticipants:4}:{}),session_type:"SCRIM",session_id:scrimId};
   const receipt={receiptId:receiptIds[0],tmidNumber,rawSha256:groupHash,status:"assembled"};
   processStructured({raw,parsed,receipt,row:{raw_sha256:groupHash}});
  }
 }
 const comparable=[...groups.values()];
 if(comparable.length>1)add("scrim_structured_evidence_disagreement","block",{groups:comparable.map(g=>g.map(x=>x.receiptId))});
 if(actors.size<2)add("scrim_distinct_submitters_missing","block");
 const distinctEvidence=comparable.some(g=>g.some(a=>g.some(b=>a.tmidNumber!==b.tmidNumber&&a.rawSha256!==b.rawSha256)));
 if(actors.size>=2&&!distinctEvidence)add("scrim_independent_content_unconfirmed","review");
 if(plan){const side=new Map(plan.participants.map(p=>[p.tmidNumber,p.side]));const opposite=comparable.some(g=>g.some(a=>g.some(b=>side.get(a.tmidNumber)!==side.get(b.tmidNumber)&&a.rawSha256!==b.rawSha256)));if(!opposite)add("scrim_opposing_side_evidence_unconfirmed","review");}
 // A same-hash upload remains its own receipt; neither identical nor different
 // hashes prove independent recording. A future frozen plan sets actual quorum.
 if(JSON.stringify(session)!==JSON.stringify(await getSession())||JSON.stringify(participants)!==JSON.stringify(await getParticipants())||JSON.stringify(rows)!==JSON.stringify(await getReceipts())||frozen?.sha256!==(await readFrozenScrimPlan(db,{leagueId,scrimId}))?.sha256)add("scrim_reconciliation_inputs_changed","block");
 if(JSON.stringify(expectedRoom)!==JSON.stringify(await readReportedRoom(db,{leagueId,sessionKind:"scrim",sessionId:scrimId})))add("scrim_reconciliation_inputs_changed","block");
 if(JSON.stringify(activation)!==JSON.stringify(await readScrimActivation(db,{leagueId,scrimId})))add("scrim_reconciliation_inputs_changed","block");
 if(JSON.stringify(validity)!==JSON.stringify(await readBoundScrimValidity(db,{leagueId,scrimId})))add("scrim_reconciliation_inputs_changed","block");
 if(findings.some(f=>f.code==="scrim_reconciliation_inputs_changed"))fragmentAssembly=null;
 const activationConfirmed=!!plan&&activation?.planSha256===frozen.sha256&&activation.startedAt>=plan.frozenAt&&activation.confirmedAt>=activation.startedAt;
 // Keep this separate from legacy review and competitive publication. Mixed
 // evidence, incomplete receipts and changed scope cannot produce agreement.
 const recorderComparison=receipts.some(r=>r.comparison==="observation_only")?
  compareRecorderScrimCandidates(receipts,plan,{
   coverageComplete:rows.length<=MAX_RECEIPTS&&!findings.some(f=>f.code==="scrim_receipt_limit_exceeded")&&receipts.length===rows.length&&participants.length>=2&&participants.length<=64&&!findings.some(f=>f.code==="scrim_reconciliation_inputs_changed"),
   contextConfirmed:activationConfirmed&&session.status==="closed"&&session.closed_at>=activation.startedAt&&
    rows.every(r=>r.received_at>=activation.startedAt)&&validity?.rules?.enabled===true&&!!validity.scoring&&
    !findings.some(f=>f.severity==="block"&&!["scrim_distinct_submitters_missing"].includes(f.code))
  }):null;
 const scoringBlockers=[];
 if(scoringSelection!==null){
  if(isRoomRotationPlan(plan))scoringBlockers.push("scrim_room_scoring_uncommissioned");
  if(!validity?.scoring)scoringBlockers.push("scrim_scoring_policy_required");
  if(!activationConfirmed||session.status!=="closed"||session.closed_at<activation.startedAt||rows.some(r=>r.received_at<activation.startedAt))scoringBlockers.push("scrim_scoring_activation_unconfirmed");
  if(findings.some(f=>f.code==="scrim_receipt_limit_exceeded")||rows.length>MAX_RECEIPTS||findings.some(f=>f.code==="scrim_reconciliation_inputs_changed"||f.code==="scrim_frozen_plan_scope_mismatch"||f.code==="scrim_validity_binding_mismatch"||expectedRoom&&f.severity==="block"&&(/room|server_login/.test(f.code))))scoringBlockers.push("scrim_scoring_coverage_unconfirmed");
  const expectedCandidates=needsAssembly?(fragmentAssembly??[]).length:rows.length;
  if(needsAssembly&&((fragmentAssembly??[]).some(x=>x.status!=="assembled")||structured.length!==rows.length)||scoringCandidates.length!==expectedCandidates||scoringCandidates.length<2||scoringCandidates.some(x=>x.candidate?.status!=="calculated"))scoringBlockers.push("scrim_scoring_candidate_unconfirmed");
  const side=new Map((plan?.participants??[]).map(p=>[p.tmidNumber,p.side]));
  if(!scoringCandidates.some(a=>scoringCandidates.some(b=>side.has(a.tmidNumber)&&side.has(b.tmidNumber)&&side.get(a.tmidNumber)!==side.get(b.tmidNumber)&&a.rawSha256!==b.rawSha256)))scoringBlockers.push("scrim_scoring_opposing_evidence_required");
  if(new Set(scoringCandidates.map(x=>JSON.stringify(x.candidate??null))).size>1)scoringBlockers.push("scrim_scoring_candidate_disagreement");
 }
 const scoringPreview=scoringSelection===null?null:{status:scoringBlockers.length?"blocked":"candidate_agreement",blockers:scoringBlockers,candidates:scoringCandidates.map(x=>({receiptId:x.receiptId,tmidNumber:x.tmidNumber,status:x.candidate?.status??"unavailable",findings:x.candidate?.findings??[],error:x.error??null})),result:scoringBlockers.length?null:scoringCandidates[0]?.candidate??null,competitiveCreditAllowed:false};
 const status=findings.some(f=>f.severity==="block")?"blocked":findings.some(f=>f.severity==="review")?"review":"candidate_agreement";
 return {schema:"zenith.scrim-reconciliation.v1",leagueId,scrimId,seasonId:session.season_id,queueKey:session.queue_key,policy:session.policy,sessionStatus:session.status,evidenceRevision:session.evidence_revision,status,...(fragmentAssembly?{fragmentAssembly}:{}),acceptanceReady:false,acceptanceBlockers:[...(!validity&&session.policy!=="development"?["scrim_validity_policy_required"]:[]),...(!plan?["scrim_frozen_plan_required"]:[]),...(!activationConfirmed?["scrim_activation_confirmation_required"]:[]),...(activationConfirmed&&rows.some(r=>r.received_at<activation.startedAt)?["scrim_evidence_received_before_activation"]:[]),...(validity&&session.policy!=="development"?["scrim_round_classification_required"]:[]),"scrim_scoring_policy_required","scrim_authoritative_verification_required"],validityPolicy:validity,expectedRoom,scoringPreview,...(recorderComparison?{recorderComparison}:{}),competitiveCreditAllowed:false,activation:activationConfirmed?activation:null,frozenPlan:plan?{sha256:frozen.sha256,frozenAt:plan.frozenAt,sidePolicyVersion:plan.sidePolicyVersion,participants:plan.participants.map(({tmidNumber,side})=>({tmidNumber,side})),maps:plan.maps,...(isRoomRotationPlan(plan)?{roomPolicy:plan.roomPolicy}:{})}:null,participants,coverageComplete:rows.length<=MAX_RECEIPTS&&!findings.some(f=>f.code==="scrim_receipt_limit_exceeded")&&participants.length<=64&&!findings.some(f=>f.code==="scrim_reconciliation_inputs_changed"),receipts,findings,comparableGroups:comparable.map(g=>g.map(x=>x.receiptId)),distinctComparableSubmitters:[...actors.keys()].sort((a,b)=>a-b)};
}
