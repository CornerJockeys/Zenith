import {readScrimValidityPolicy,normalizeScrimValidityPolicy} from "../scrim-validity-policy.js";
import {normalizeFfaScoringPolicy} from "../scrim-ffa-scoring.js";
const scope=leagueId=>({leagueId,seasonId:"sandbox-weekend",queueKey:"development",kind:"development"});
const fail=code=>{throw Error(code)};
const int=(n,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const text=(s,max)=>typeof s==="string"&&s.length>0&&s.length<=max&&s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s);
export function normalizeFfaMaps(value){
 if(!Array.isArray(value)||!int(value.length,1,32))fail("invalid_scrim_ffa_config");
 const keys=new Set(),uids=new Set();
 const normalized=value.map(m=>{
  if(!m||typeof m!=="object"||Array.isArray(m)||Object.keys(m).sort().join(",")!=="key,name,uid"||typeof m.key!=="string"||!/^[A-Za-z0-9._:-]{1,120}$/.test(m.key)||!text(m.uid,120)||!text(m.name,160)||keys.has(m.key)||uids.has(m.uid))fail("invalid_scrim_ffa_config");
  keys.add(m.key);uids.add(m.uid);return {key:m.key,uid:m.uid,name:m.name};
 });
 if(new TextEncoder().encode(JSON.stringify(normalized)).length>12000)fail("invalid_scrim_ffa_config");
 return normalized;
}
async function configFor(db,leagueId,p){
 if(!p||p.scoring?.method!=="ffa_map_placement_v1"||!p.rules.enabled||p.rules.teamSize!==1||p.rules.ratingAllowed||p.rules.eligibilityPoints!==0)return null;
 const row=await db.prepare("SELECT maps_json FROM scrim_ffa_config_revisions WHERE league_id=? AND season_id='sandbox-weekend' AND queue_key='development' AND policy='development' AND revision=?").bind(leagueId,p.revision).first();
 if(!row)return null;
 const maps=normalizeFfaMaps(JSON.parse(row.maps_json));
 if(maps.length!==p.rules.mapCount)fail("scrim_ffa_config_invalid");
 return {revision:p.revision,effectiveAt:p.effectiveAt,maps,minScoringRoundsPerMap:p.rules.minScoringRoundsPerMap,scoring:p.scoring};
}
export async function readFfaConfig(db,leagueId,now=Math.floor(Date.now()/1000)){
 const s=scope(leagueId);
 const latest=await readScrimValidityPolicy(db,s),effective=await readScrimValidityPolicy(db,s,now);
 return {schema:"zenith.scrim-ffa-configuration.v1",environment:"testing",leagueId,seasonId:s.seasonId,queueKey:s.queueKey,latestRevision:latest?.revision??0,latestEffectiveAt:latest?.effectiveAt??null,latest:await configFor(db,leagueId,latest),effective:await configFor(db,leagueId,effective)};
}
export async function recordFfaConfig(db,leagueId,{actor,productionTmid,technicalActor,input},now=Math.floor(Date.now()/1000)){
 if(!input||typeof input!=="object"||Object.keys(input).sort().join(",")!=="confirm,expectedRevision,maps,reason,scoring,minScoringRoundsPerMap".split(",").sort().join(",")||input.confirm!==true||!int(input.expectedRevision,0)||typeof input.reason!=="string"||!text(input.reason.trim(),500))fail("invalid_scrim_ffa_config");
 if(!int(technicalActor,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,technicalActor).first())fail("scrim_ffa_config_actor_unavailable");
 const maps=normalizeFfaMaps(input.maps),scoring=normalizeFfaScoringPolicy(input.scoring);
 const rules=normalizeScrimValidityPolicy("development",{enabled:true,teamSize:1,mapCount:maps.length,minScoringRoundsPerMap:input.minScoringRoundsPerMap,ratingAllowed:false,eligibilityPoints:0});
 const before=await readScrimValidityPolicy(db,scope(leagueId));
 if(input.expectedRevision!==(before?.revision??0)||before?.effectiveAt>now)fail("scrim_ffa_config_changed");
 const revision=input.expectedRevision+1,effectiveAt=now+1,reason=input.reason.trim();
 try{
 await db.batch([
 db.prepare("INSERT INTO scrim_validity_policies(league_id,season_id,queue_key,policy,revision,effective_at,enabled,team_size,map_count,min_scoring_rounds,rating_allowed,eligibility_points,actor_tmid_number,reason,recorded_at,scoring_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,"sandbox-weekend","development","development",revision,effectiveAt,1,1,maps.length,rules.minScoringRoundsPerMap,0,0,technicalActor,reason,now,JSON.stringify(scoring)),
 db.prepare("INSERT INTO scrim_ffa_config_revisions(league_id,season_id,queue_key,policy,revision,maps_json) VALUES(?,?,?,?,?,?)").bind(leagueId,"sandbox-weekend","development","development",revision,JSON.stringify(maps)),
 db.prepare("INSERT INTO ops_audit_events (event_id,league_id,event_type,event_at,actor_discord_user_id,source,request_json,result_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),leagueId,"admin.scrim.ffa_config_changed",now,actor,"activity.testing",JSON.stringify({productionTmid,expectedRevision:input.expectedRevision,reason,maps,scoring,minScoringRoundsPerMap:rules.minScoringRoundsPerMap}),JSON.stringify({revision,effectiveAt}),now)
 ]);
 }catch(e){if(/scrim_validity_revision_conflict|UNIQUE constraint failed/.test(String(e?.message)))fail("scrim_ffa_config_changed");throw e;}
 return readFfaConfig(db,leagueId,now);
}
