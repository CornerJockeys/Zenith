import {FFA_PLAN_VERSION,TEAM_PLAN_VERSION,FFA_SLOTS,isFfaPlan,validFfaField} from "./scrim-format.js";
import {checkScrimAdmission} from "./scrim-admission.js";
import {buildParticipantResolver} from "./match-evidence-identity.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const uid=x=>typeof x==="string"&&x.length>0&&x.length<=120&&x===x.trim()&&!/[\u0000-\u001f\u007f]/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
export const ROOM_ROTATION_POLICY=Object.freeze({kind:"room-rotation-v1",mapCount:3});
export const isRoomRotationPlan=plan=>plan?.roomPolicy?.kind==="room-rotation-v1"&&plan.roomPolicy.mapCount===3;
export function normalizeScrimPlanRequest(plan,ids){
 if(!plan||typeof plan!=="object"||Array.isArray(plan)||![TEAM_PLAN_VERSION,FFA_PLAN_VERSION].includes(plan.sidePolicyVersion)||
 !Array.isArray(plan.participants)||plan.participants.length!==ids.length||ids.length%2!==0||
 !Array.isArray(plan.maps)||plan.maps.length>32||
 (Object.hasOwn(plan,"roomPolicy")?(!isRoomRotationPlan(plan)||Object.keys(plan.roomPolicy).sort().join(",")!=="kind,mapCount"||!isFfaPlan(plan)||plan.maps.length!==0||Object.hasOwn(plan,"configRevision")):plan.maps.length<1))fail("invalid_scrim_plan");
 if(Object.hasOwn(plan,'configRevision')&&(!isFfaPlan(plan)||!positive(plan.configRevision)))fail('invalid_scrim_plan');
 const participants=plan.participants.map(p=>{
  if(!p||!positive(p.tmidNumber)||typeof p.discordUserId!=="string"||!/^\d{5,32}$/.test(p.discordUserId)||!(isFfaPlan(plan)?FFA_SLOTS:["A","B"]).includes(p.side))fail("invalid_scrim_plan");
  return {tmidNumber:p.tmidNumber,discordUserId:p.discordUserId,side:p.side};
 }).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 if(JSON.stringify(participants.map(p=>p.tmidNumber))!==JSON.stringify(ids)||
 new Set(participants.map(p=>p.discordUserId)).size!==ids.length||
 (isFfaPlan(plan)?!validFfaField(participants):participants.filter(p=>p.side==="A").length!==ids.length/2))fail("invalid_scrim_plan");
 const maps=plan.maps.map((m,i)=>{
  if(!m||m.order!==i+1||!uid(m.uid)||!key(m.key))fail("invalid_scrim_plan");
  return {order:m.order,key:m.key,uid:m.uid};
 });
 // Repeated map UIDs are legal in a plan; order is authoritative.
 return {sidePolicyVersion:plan.sidePolicyVersion,participants,maps,...(plan.configRevision!==undefined?{configRevision:plan.configRevision}:{}),...(isRoomRotationPlan(plan)?{roomPolicy:ROOM_ROTATION_POLICY}:{})};
}
export async function prepareFrozenScrimPlan(db,{leagueId,scrimId,seasonId,queueKey,policy,request,now}){
 const admission=await checkScrimAdmission(db,{leagueId,seasonId,queueKey,participants:request.participants},{now});
 if(!admission.allowed)fail("scrim_plan_admission_denied");
 const ids=request.participants.map(p=>p.tmidNumber);
 const records=(await db.prepare("SELECT tmid_number,discord_user_id,tm_account_id,tm_name,membership_status FROM player_records WHERE league_id=? AND tmid_number IN ("+ids.map(()=>"?").join(",")+")").bind(leagueId,...ids).all()).results??[];
 const byId=new Map(records.map(x=>[Number(x.tmid_number),x]));
 const participants=request.participants.map(p=>{
  const r=byId.get(p.tmidNumber);
  if(!r||r.discord_user_id!==p.discordUserId||r.membership_status!=="active"||!uid(r.tm_account_id)||typeof r.tm_name!=="string"||!r.tm_name.trim())fail("scrim_plan_identity_changed");
  return {...p,accountId:r.tm_account_id,name:r.tm_name};
 });
 if(new Set(participants.map(p=>p.accountId)).size!==participants.length)fail("scrim_plan_identity_changed");
 const plan={schema:"zenith.scrim-plan.v1",leagueId,scrimId,seasonId,queueKey,policy,frozenAt:now,sidePolicyVersion:request.sidePolicyVersion,participants,maps:request.maps,scoringPolicy:null,...(request.configRevision!==undefined?{configRevision:request.configRevision}:{}),...(isRoomRotationPlan(request)?{roomPolicy:ROOM_ROTATION_POLICY}:{})};
 const json=JSON.stringify(plan),sha256=await digest(json);
 return {plan,sha256,statement:db.prepare("INSERT INTO scrim_frozen_plans(league_id,scrim_id,plan_json,plan_sha256,frozen_at) VALUES(?,?,?,?,?)").bind(leagueId,scrimId,json,sha256,now)};
}
export async function readFrozenScrimPlan(db,{leagueId,scrimId}){
 const row=await db.prepare("SELECT plan_json,plan_sha256,frozen_at FROM scrim_frozen_plans WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 if(!row)return null;
 if(await digest(row.plan_json)!==row.plan_sha256)fail("scrim_plan_integrity_failure");
 let plan;try{plan=JSON.parse(row.plan_json);}catch{fail("scrim_plan_integrity_failure");}
 if(plan?.schema!=="zenith.scrim-plan.v1"||plan.leagueId!==leagueId||plan.scrimId!==scrimId||plan.frozenAt!==row.frozen_at)fail("scrim_plan_integrity_failure");
 return {plan,sha256:row.plan_sha256};
}
export function frozenPlanMatchesRequest(plan,request){
 return JSON.stringify({sidePolicyVersion:plan.sidePolicyVersion,participants:plan.participants.map(({tmidNumber,discordUserId,side})=>({tmidNumber,discordUserId,side})),maps:plan.maps,...(plan.configRevision!==undefined?{configRevision:plan.configRevision}:{}),...(isRoomRotationPlan(plan)?{roomPolicy:ROOM_ROTATION_POLICY}:{})})===JSON.stringify(request);
}
// Diagnostic static-side validation. Native Red/Blue mapping is deliberately
// not inferred; compare the two groups as an unordered partition.
export function inspectScrimPlanEvidence(parsed,plan){
 const findings=[],add=(code,severity,details={})=>findings.push({code,severity,...details});
 const roomPilot=isRoomRotationPlan(plan);
 if(parsed.maps.length!==(roomPilot?3:plan.maps.length))add("scrim_plan_map_count_mismatch","block");
 if(roomPilot&&new Set(parsed.maps.map(m=>m.uid).filter(Boolean)).size!==parsed.maps.length)add("scrim_room_map_identity_unconfirmed","block");
 const resolve=buildParticipantResolver(plan.participants,{strict:true});
 const expected=plan.participants.map(p=>p.tmidNumber).sort((a,b)=>a-b);
 const partition=groups=>JSON.stringify(groups.map(g=>[...g].sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]));
 const ffa=isFfaPlan(plan);
 const expectedPartition=partition(["A","B"].map(side=>plan.participants.filter(p=>p.side===side).map(p=>p.tmidNumber)));
 const check=(players,podium,location)=>{
  const seen=new Set(),teams=new Map();
  let incomplete=false;
  for(const p of players??[]){
   const {entry}=resolve(p,podium);
   if(!entry){incomplete=true;add("scrim_plan_participant_identity_unconfirmed","block",location);continue;}
   if(seen.has(entry.tmidNumber)){incomplete=true;add("scrim_plan_duplicate_participant","block",location);continue;}
   seen.add(entry.tmidNumber);
   if(ffa)continue;
   if(p.team==null||!(typeof p.team==="string"&&p.team.trim()||Number.isSafeInteger(p.team))){incomplete=true;continue;}
   const team=String(p.team),group=teams.get(team)??[];group.push(entry.tmidNumber);teams.set(team,group);
  }
  if(JSON.stringify([...seen].sort((a,b)=>a-b))!==JSON.stringify(expected)){incomplete=true;add("scrim_plan_field_unconfirmed","review",location);}
  if(ffa)return;
  if(incomplete){add("scrim_plan_side_partition_unconfirmed","review",location);return;}
  if(teams.size!==2||partition([...teams.values()])!==expectedPartition)add("scrim_plan_side_partition_mismatch","block",location);
 };
 for(const [mapIndex,m] of parsed.maps.entries()){
  if(!roomPilot&&m.uid!==plan.maps[mapIndex]?.uid)add("scrim_plan_map_order_mismatch","block",{mapIndex});
  if(m.expectedParticipants!==expected.length)add("scrim_plan_expected_field_mismatch","review",{mapIndex});
  for(const r of m.rounds??[])if(r.kind==="scoring")check(r.players,m.finalPodium??[],{mapIndex,roundIndex:r.roundIndex});
  check(m.finalPodium,[],{mapIndex,podium:true});
 }
 return findings;
}
