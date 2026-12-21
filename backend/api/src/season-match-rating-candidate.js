// Staged calculation only: never interpret a candidate as accepted evidence.
// No caller-provided data can be written to the match ledger by this module.
import {normalizeMatchEloPreviewPolicy,calculateOpponentPairwiseMatchUpdates} from './season-match-rating-preview.js';
const fail=()=>{throw Error('match_placement_candidate_unconfirmed')};
const integer=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,160}$/.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function normalizeMatchPlacementCandidatePolicy(p){
 if(p?.method!=='opponent_pairwise_placement_candidate_v1')throw Error('invalid_match_placement_candidate_policy');
 const q=normalizeMatchEloPreviewPolicy({...p,method:'opponent_pairwise_reported_points_v1'});
 return {...q,method:p.method};
}
export function planMatchPlacementCandidate(policy,states,input){
 policy=normalizeMatchPlacementCandidatePolicy(policy);
 // Explicitly NO authoritative claim. This reserved format requires full,
 // distinct finish positions; DNF/ties and partial rounds remain uncalibrated.
 if(input?.schema!=='zenith.match-rating-placement-candidate.v1'||input.competitiveCreditAllowed!==false||
 ![input.leagueId,input.seasonId,input.matchId,input.sourceId,input.homeTeamKey,input.awayTeamKey].every(key)||
 input.homeTeamKey===input.awayTeamKey||!integer(input.eventId,1)||!sha(input.sourceResultSha256)||
 !integer(input.startedAt,1)||!integer(input.closedAt,input.startedAt)||
 !Array.isArray(input.rounds)||input.rounds.length<1||input.rounds.length>1000)fail();
 const IDs=new Set(),teams=new Map(),roundCounts=new Map(),rounds=[];
 for(const round of input.rounds){
  if(!key(round?.roundKey)||IDs.has(round.roundKey)||!Array.isArray(round.finishOrder)||round.finishOrder.length!==4)fail();
  IDs.add(round.roundKey);
  const players=new Set(),positions=new Set(),rows=[];
  for(const p of round.finishOrder){
   if(!integer(p?.tmidNumber,1)||![input.homeTeamKey,input.awayTeamKey].includes(p.franchiseKey)||
    !integer(p.position,1,4)||p.finished!==true||p.dnf!==false||players.has(p.tmidNumber)||positions.has(p.position)||
    teams.has(p.tmidNumber)&&teams.get(p.tmidNumber)!==p.franchiseKey)fail();
   players.add(p.tmidNumber);positions.add(p.position);teams.set(p.tmidNumber,p.franchiseKey);
   roundCounts.set(p.tmidNumber,(roundCounts.get(p.tmidNumber)??0)+1);
   // Higher comparison score corresponds to a better explicitly stated finish.
   rows.push({tmidNumber:p.tmidNumber,franchiseKey:p.franchiseKey,points:5-p.position});
  }
  if(rows.filter(p=>p.franchiseKey===input.homeTeamKey).length!==2)fail();
  rounds.push(rows);
 }
 const participants=[...teams.keys()].sort((a,b)=>a-b);
 if(participants.length>8)fail();
 const updates=calculateOpponentPairwiseMatchUpdates(policy,states,participants,rounds).map(p=>({...p,roundsPlayed:roundCounts.get(p.tmidNumber)}));
 return {schema:'zenith.season-match-rating-candidate.v1',leagueId:input.leagueId,seasonId:input.seasonId,matchId:input.matchId,eventId:input.eventId,sourceId:input.sourceId,sourceResultSha256:input.sourceResultSha256,startedAt:input.startedAt,closedAt:input.closedAt,policy,updates,competitiveCreditAllowed:false,officialRatingChanged:false,blockers:['current_run_evidence_not_validated','match_placement_policy_not_approved','match_rating_stream_not_commissioned']};
}
