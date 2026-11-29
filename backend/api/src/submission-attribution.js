import {authorizeReplaySubmission,UNCREDITED_CLAIM} from "./match-submission-access.js";
import {authorizeCapabilityRequest} from "./capability-sessions.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const fail=x=>{throw Error(x)};
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const fixture=(db,a)=>db.prepare(`SELECT m.season_id,m.status,m.schedule_version,m.home_team_key,m.away_team_key,h.display_name AS home_name,w.display_name AS away_name
 FROM matches m JOIN franchises h ON h.league_id=m.league_id AND h.franchise_key=m.home_team_key
 JOIN franchises w ON w.league_id=m.league_id AND w.franchise_key=m.away_team_key
 WHERE m.league_id=? AND m.match_id=?`).bind(a.leagueId,a.matchId).first();
const identity=(db,a)=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND discord_user_id=? AND tmid_number=?").bind(a.leagueId,a.discordUserId,a.tmidNumber).first();
// This is a preview, not a credit grant. Reuse the canonical receipt access
// service, including registered-but-unaffiliated evidence and cancelled scope.
export async function readMatchAttributionOptions(db,a,{now=Math.floor(Date.now()/1000)}={}){
 if(!key(a.leagueId)||!key(a.matchId)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!Number.isSafeInteger(a.tmidNumber)||a.tmidNumber<1||!["testing","production"].includes(a.environment)||!Number.isSafeInteger(now)||now<1)fail("invalid_attribution_scope");
 if(!await identity(db,a))fail("registered_player_required");
 const g=await generation(db,a.leagueId),m=await fixture(db,a);
 if(!m||(a.environment==="testing"&&m.season_id!=="sandbox-weekend"))fail("match_not_found");
 const teams=[{key:m.home_team_key,name:m.home_name},{key:m.away_team_key,name:m.away_name}];
 const evaluate=async()=>{
  const options=[];
  for(const team of teams){
   // Nontransportable historical keys must not be suggested as valid inputs.
   if(!key(team.key))continue;
   const result=await authorizeReplaySubmission(db,{leagueId:a.leagueId,matchId:a.matchId,discordUserId:a.discordUserId,franchiseKey:team.key,now});
   if(!result.ok||result.tmidNumber!==a.tmidNumber||result.seasonId!==m.season_id||result.scheduleVersion!==m.schedule_version)fail("attribution_context_changed");
   if(result.creditedFranchiseKey===team.key)options.push({claim:team.key,franchiseKey:team.key,label:team.name,kind:"franchise",basis:result.role});
  }
  return options;
 };
 const options=await evaluate();
 if(JSON.stringify(options)!==JSON.stringify(await evaluate())||JSON.stringify(m)!==JSON.stringify(await fixture(db,a))||g!==await generation(db,a.leagueId)||!await identity(db,a))fail("attribution_context_changed");
 return {schema:"zenith.match-attribution-options.v1",matchId:a.matchId,seasonId:m.season_id,scheduleVersion:m.schedule_version,matchStatus:m.status,asOf:now,
  options:[...options,{claim:UNCREDITED_CLAIM,franchiseKey:null,label:"Uncredited evidence",kind:"uncredited",basis:"registered_player"}],
  selectionRequired:true,ambiguous:options.length>1,creditGuaranteed:false,independentQuorumGuaranteed:false};
}
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleRecorderAttribution(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/recorder\/matches\/([A-Za-z0-9._:-]{1,120})\/attribution$/);
 if(!route)return reply({error:"recorder_route_not_found"},404);
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 if(!env?.OPS_CONTROL_DB)return reply({error:"attribution_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 if(url.search)return reply({error:"invalid_attribution_query"},400);
 try{
  const result=await readMatchAttributionOptions(env.OPS_CONTROL_DB,{leagueId,matchId:route[1],tmidNumber:auth.session.actor.tmidNumber,discordUserId:auth.session.actor.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"});
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
  if(!fresh.ok)return fresh.response;
  return reply(result);
 }catch(e){
  const code=e?.message;
  if(code==="registered_player_required")return reply({error:code},403);
  if(code==="match_not_found")return reply({error:code},404);
  if(code==="attribution_context_changed")return reply({error:code},409);
  return reply({error:"attribution_unavailable"},503);
 }
}
