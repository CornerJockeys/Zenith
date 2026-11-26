import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function readScrimActivation(db,{leagueId,scrimId}){
 const row=await db.prepare("SELECT plan_sha256,started_at,confirmed_at FROM scrim_plan_activations WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 return row?{planSha256:row.plan_sha256,startedAt:row.started_at,confirmedAt:row.confirmed_at}:null;
}
export async function confirmScrimActivation(db,{leagueId,scrimId,planSha256,startedAt},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||!key(scrimId)||typeof planSha256!=="string"||!/^[a-f0-9]{64}$/.test(planSha256)||!Number.isSafeInteger(startedAt)||startedAt<=0||!Number.isSafeInteger(now)||startedAt>now)throw Error("invalid_scrim_activation");
 const scope={leagueId,scrimId},lookup=()=>readScrimActivation(db,scope);
 const compare=a=>{
  if(a.planSha256!==planSha256||a.startedAt!==startedAt)throw Error("scrim_activation_conflict");
  return {scrimId,status:"activated",...a};
 };
 const previous=await lookup();if(previous)return compare(previous);
 const frozen=await readFrozenScrimPlan(db,scope);
 if(!frozen||frozen.sha256!==planSha256||startedAt<frozen.plan.frozenAt)throw Error("scrim_activation_context_changed");
 try{await db.prepare("INSERT INTO scrim_plan_activations(league_id,scrim_id,plan_sha256,started_at,confirmed_at) VALUES(?,?,?,?,?)").bind(leagueId,scrimId,planSha256,startedAt,now).run();}
 catch(e){const concurrent=await lookup();if(concurrent)return compare(concurrent);if(String(e?.message??"").includes("scrim_activation_context_changed"))throw Error("scrim_activation_context_changed");throw e;}
 return compare(await lookup());
}
