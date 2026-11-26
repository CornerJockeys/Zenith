import {getSeasonCalendar,saveSeasonCalendar,previewFixturePlan,publishFixturePlan} from "./calendar-service.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const MAX_BODY=128*1024;
async function readInput(request){
 const reader=request.body?.getReader();if(!reader)throw Error("invalid_json");
 const chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw Error("calendar_body_too_large");}chunks.push(value);}
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{throw Error("invalid_json");}
}
const conflicts=["calendar_revision_conflict","calendar_published","season_not_editable","existing_regular_fixtures","already_published","fixture_plan_changed","fixture_plan_not_ready","fixture_plan_not_publishable","inactive_fixture_team","published_fixture_scope"];
const invalid=["invalid_json","calendar_confirmation_required","calendar_outside_season","inactive_or_unknown_calendar_team","regular_weeks_required","overlapping_calendar_weeks","duplicate_calendar_team","quota_on_nonregular_week","odd_weekly_quota","fixture_count_out_of_bounds","too_many_bye_weeks","duplicate_rivalry","duplicate_calendar_division","fixture_confirmation_required"];
// Only call through a trusted administrator or the isolated sandbox operator.
export async function handleCalendarAdmin(request,db,leagueId,seasonId,actorTmid,action){
 try{
  if(!db)return reply({error:"calendar_unavailable"},503);
  if(!Number.isSafeInteger(actorTmid)||actorTmid<1)return reply({error:"admin_identity_required"},403);
  if(action==="calendar"&&request.method==="GET")return reply(await getSeasonCalendar(db,leagueId,seasonId));
  if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
  const input=await readInput(request);
  if(action==="calendar")return reply(await saveSeasonCalendar(db,leagueId,seasonId,actorTmid,input),201);
  if(action==="preview")return reply(await previewFixturePlan(db,leagueId,seasonId,input));
  if(action==="publish")return reply(await publishFixturePlan(db,leagueId,seasonId,actorTmid,input),201);
  return reply({error:"calendar_route_not_found"},404);
 }catch(error){
  const code=String(error?.message??"");
  if(code==="calendar_body_too_large")return reply({error:code},413);
  if(["season_not_found","division_not_found"].includes(code))return reply({error:code},404);
  const conflict=conflicts.find(c=>code.includes(c));if(conflict)return reply({error:conflict},409);
  if(invalid.includes(code)||/^invalid_[a-z_]+$/.test(code))return reply({error:code},400);
  return reply({error:"calendar_unavailable"},503);
 }
}
export async function readCompetitionCalendar(db,leagueId,seasonId){
 try{
  const calendar=await getSeasonCalendar(db,leagueId,seasonId);
  return reply({seasonId,revision:calendar.revision,timeZone:"America/New_York",weeks:calendar.config?.weeks??[],publishedDivisions:calendar.publications.map(p=>p.division)});
 }catch(error){return reply({error:error.message==="season_not_found"?"season_not_found":"calendar_unavailable"},error.message==="season_not_found"?404:503);}
}
