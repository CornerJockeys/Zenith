import {FFA_SCORING_METHOD} from "./scrim-format.js";
import {normalizeScrimScoringPolicy} from "./scrim-scoring-candidate.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const kinds=["competitive","casual","development"];
const fail=x=>{throw Error(x)};
const fields=["enabled","teamSize","mapCount","minScoringRoundsPerMap","ratingAllowed","eligibilityPoints"];
export function normalizeScrimValidityPolicy(kind,value){
 if(!kinds.includes(kind)||!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==fields.length||Object.keys(value).some(k=>!fields.includes(k))||
 typeof value.enabled!=="boolean"||!int(value.teamSize,1,32)||!int(value.mapCount,1,32)||!int(value.minScoringRoundsPerMap,1,1000)||
 typeof value.ratingAllowed!=="boolean"||!int(value.eligibilityPoints,0,1000000)||
 kind!=="competitive"&&value.ratingAllowed||kind==="development"&&value.eligibilityPoints!==0||!value.enabled&&(value.ratingAllowed||value.eligibilityPoints!==0))fail("invalid_scrim_validity_policy");
 return Object.fromEntries(fields.map(k=>[k,value[k]]));
}
function decode(row){
 if(!row)return null;
 return {schema:"zenith.scrim-validity-policy.v1",seasonId:row.season_id,queueKey:row.queue_key,kind:row.policy,revision:row.revision,effectiveAt:row.effective_at,recordedAt:row.recorded_at,actorTmidNumber:row.actor_tmid_number,reason:row.reason,scoring:normalizeScrimScoringPolicy(row.scoring_json==null?null:JSON.parse(row.scoring_json)),rules:normalizeScrimValidityPolicy(row.policy,{enabled:row.enabled===1,teamSize:row.team_size,mapCount:row.map_count,minScoringRoundsPerMap:row.min_scoring_rounds,ratingAllowed:row.rating_allowed===1,eligibilityPoints:row.eligibility_points})};
}
function validateScope({leagueId,seasonId,queueKey,kind}){
 if(![leagueId,seasonId,queueKey].every(key)||!kinds.includes(kind))fail("invalid_scrim_validity_scope");
}
export async function readScrimValidityPolicy(db,scope,asOf=null){
 validateScope(scope);
 if(asOf!==null&&!int(asOf,1))fail("invalid_scrim_validity_scope");
 const {leagueId,seasonId,queueKey,kind}=scope;
 return decode(await db.prepare("SELECT * FROM scrim_validity_policies WHERE league_id=? AND season_id=? AND queue_key=? AND policy=?"+(asOf===null?"":" AND effective_at<=?")+" ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId,queueKey,kind,...(asOf===null?[]:[asOf])).first());
}
export async function recordScrimValidityPolicy(db,args,{now=Math.floor(Date.now()/1000)}={}){
 validateScope(args);
 const {leagueId,seasonId,queueKey,kind,actorTmidNumber,input}=args;
 if(!int(now,1)||!int(actorTmidNumber,1)||input?.confirm!==true||!int(input.expectedRevision,0)||!int(input.effectiveAt,now)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_scrim_validity_confirmation");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const rules=normalizeScrimValidityPolicy(kind,input.rules),scoring=normalizeScrimScoringPolicy(input.scoring),latest=await readScrimValidityPolicy(db,args);
 if(scoring?.method===FFA_SCORING_METHOD&&(kind!=="development"||rules.teamSize!==1||rules.ratingAllowed||rules.eligibilityPoints!==0))fail("invalid_scrim_scoring_policy");
 if(input.expectedRevision!==(latest?.revision??0)||input.effectiveAt<=(latest?.effectiveAt??0))fail("scrim_validity_revision_conflict");
 try{
 await db.prepare("INSERT INTO scrim_validity_policies(league_id,season_id,queue_key,policy,revision,effective_at,enabled,team_size,map_count,min_scoring_rounds,rating_allowed,eligibility_points,actor_tmid_number,reason,recorded_at,scoring_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,queueKey,kind,input.expectedRevision+1,input.effectiveAt,Number(rules.enabled),rules.teamSize,rules.mapCount,rules.minScoringRoundsPerMap,Number(rules.ratingAllowed),rules.eligibilityPoints,actorTmidNumber,input.reason.trim(),now,scoring===null?null:JSON.stringify(scoring)).run();
 }catch(e){if(String(e?.message??"").includes("scrim_validity_revision_conflict")||String(e?.message??"").includes("UNIQUE constraint failed"))fail("scrim_validity_revision_conflict");throw e;}
 return readScrimValidityPolicy(db,args,input.effectiveAt);
}
export async function readBoundScrimValidity(db,{leagueId,scrimId}){
 const row=await db.prepare("SELECT p.*,b.plan_sha256 FROM scrim_validity_bindings b JOIN scrim_validity_policies p ON p.league_id=b.league_id AND p.season_id=b.season_id AND p.queue_key=b.queue_key AND p.policy=b.policy AND p.revision=b.revision WHERE b.league_id=? AND b.scrim_id=?").bind(leagueId,scrimId).first();
 return row?{...decode(row),planSha256:row.plan_sha256}:null;
}
// Diagnostic structural constraints, not validated scoring or entitlement.
export function inspectScrimValidity(parsed,binding){
 const findings=[];
 if(parsed.maps.length!==binding.rules.mapCount)findings.push({code:"scrim_validity_map_count_mismatch",severity:"block"});
 for(const [mapIndex,m] of parsed.maps.entries()){
  const rounds=(m.rounds??[]).filter(r=>r.kind==="scoring").length;
  if(rounds<binding.rules.minScoringRoundsPerMap)findings.push({code:"scrim_validity_minimum_rounds_unconfirmed",severity:"review",mapIndex,observed:rounds,required:binding.rules.minScoringRoundsPerMap});
 }
 return findings;
}
