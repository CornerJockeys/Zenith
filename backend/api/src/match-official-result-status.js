import {readCompetitionOutcomePage} from "./competition-standings.js";
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const rows=async(db,leagueId,matchId)=>(await db.prepare("SELECT e.event_id,e.source_kind,e.source_id,r.replacement_id,r.revision,COALESCE(r.publication_method,p.publication_method) AS publication_method,EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id) AS held,EXISTS(SELECT 1 FROM ncp_withdrawal_decisions w WHERE w.event_id=e.event_id) AS withdrawn FROM league_competition_events e LEFT JOIN current_match_result_replacements r ON r.event_id=e.event_id LEFT JOIN match_publications p ON e.source_kind='publication' AND p.league_id=e.league_id AND p.match_id=e.match_id AND p.publication_id=e.source_id WHERE e.league_id=? AND e.match_id=? ORDER BY e.event_id LIMIT 2").bind(leagueId,matchId).all()).results??[];
// Narrow player-facing result DTO. Reuse the standings adapter instead of
// guessing team colors/scores or exposing receipt, staff or private player data.
export async function readMatchOfficialResultStatus(db,bucket,{leagueId,matchId}){
 const before=await generation(db,leagueId),found=await rows(db,leagueId,matchId);
 if(!found.length)return null;
 const e=found[0],base={eventId:e.event_id,sourceKind:e.source_kind,originalSourceId:e.source_id,activeSourceId:e.replacement_id??e.source_id,resultRevision:e.revision??0,adjudicated:e.publication_method==="administrative_push",matchOutcome:null,maps:[]};
 const unresolved=(status,issues)=>({...base,status,issues});
 if(found.length!==1)return unresolved("unconfirmed",["multiple_official_sources"]);
 if(e.withdrawn)return unresolved("withdrawn_unresolved",["ncp_withdrawn_unresolved"]);
 if(e.held)return unresolved("under_review",["competition_correction_held"]);
 if(e.source_kind==="publication"&&!bucket)return unresolved("unconfirmed",["competition_artifact_unavailable"]);
 const page=await readCompetitionOutcomePage(db,bucket,{leagueId,afterEventId:e.event_id-1,throughEventId:e.event_id,limit:1});
 const result=page.outcomes[0];
 if(before!==await generation(db,leagueId)||JSON.stringify(found)!==JSON.stringify(await rows(db,leagueId,matchId))||result?.matchId!==matchId||result?.sourceId!==base.activeSourceId)return {...base,activeSourceId:null,status:"unconfirmed",issues:["competition_result_context_changed"]};
 if(result.status!=="resolved")return unresolved("unconfirmed",result.issues??["competition_result_unconfirmed"]);
 return {...base,status:"resolved",issues:[],matchOutcome:result.matchOutcome,maps:result.maps.map(m=>({mapIndex:m.mapIndex,uid:m.uid,homeScore:m.homeScore,awayScore:m.awayScore,outcome:m.outcome}))};
}
