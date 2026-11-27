import {simulateEloRounds,seedEloState} from "./scrim-elo.js";
const fail=()=>{throw Error("elo_replay_input_unconfirmed")};
const int=(n,min=1)=>Number.isSafeInteger(n)&&n>=min;
// Deterministic, offline planner. The caller must supply full chronological
// season coverage, reviewed seeds and explicit placements; no live writer.
export function previewEloSeasonReplay({coverageComplete,seeds,sessions}){
 if(coverageComplete!==true||!Array.isArray(seeds)||seeds.length>1000||!Array.isArray(sessions)||sessions.length>500)fail();
 const states=new Map(),seen=new Set(),history=[];let lastClose=0;
 for(const s of seeds){if(!int(s?.tmidNumber)||!int(s.effectiveAt)||!int(s.policyRevision)||states.has(s.tmidNumber))fail();states.set(s.tmidNumber,{...seedEloState(s.tmidNumber,s.policy),effectiveAt:s.effectiveAt});}
 for(const session of sessions){
  if(typeof session?.scrimId!=="string"||!session.scrimId||seen.has(session.scrimId)||!int(session.startedAt)||!int(session.closedAt,session.startedAt)||session.startedAt<=lastClose||!int(session.policyRevision)||!Array.isArray(session.rounds)||!Array.isArray(session.participantTmids)||new Set(session.participantTmids).size!==session.participantTmids.length)fail();
  seen.add(session.scrimId);lastClose=session.closedAt;
  const field=session.participantTmids.map(id=>{const s=states.get(id);if(!s||s.effectiveAt>=session.startedAt)fail();return s;});
  const result=simulateEloRounds(session.policy,field,session.rounds);
  for(const p of result.final)states.set(p.tmidNumber,{...p,effectiveAt:session.closedAt});
  history.push({scrimId:session.scrimId,policyRevision:session.policyRevision,closedAt:session.closedAt,initial:result.initial,final:result.final});
 }
 return {schema:"zenith.elo-replay-preview.v1",history,final:[...states.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber),authoritative:false,writeAllowed:false};
}
