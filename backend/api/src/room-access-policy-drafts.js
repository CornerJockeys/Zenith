import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const fields=["purpose","classification","provider","clubId","racersPerSide","maxSpectators","admission","ready","spectators"];
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
async function authorize(db,a){
 if(![a.leagueId,a.seasonId,a.policyId].every(key)||!int(a.actorTmidNumber,1))fail("invalid_room_access_draft_scope");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
export function normalizeRoomAccessDraft(v){
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).length!==fields.length||Object.keys(v).some(k=>!fields.includes(k))
 ||!["scrim","league-match"].includes(v.purpose)||!["development","casual","competitive"].includes(v.classification)
 ||!["nadeo-club","nadeo-competition"].includes(v.provider)||!int(v.clubId,1)||!int(v.racersPerSide,1,32)||!int(v.maxSpectators,0,64)
 ||!["account-whitelist","password-only"].includes(v.admission)||!["provider-ready-manager","manual"].includes(v.ready)||!["deny","explicit-list"].includes(v.spectators)
 ||v.spectators==="deny"&&v.maxSpectators!==0||v.purpose==="league-match"&&(v.classification!=="competitive"||v.racersPerSide!==2))fail("invalid_room_access_draft");
 return Object.fromEntries(fields.map(k=>[k,v[k]]));
}
const decode=r=>r?{revision:r.revision,policy:JSON.parse(r.policy_json),actorTmidNumber:r.actor_tmid_number,reason:r.reason,recordedAt:r.recorded_at,adopted:false,providerWriteAllowed:false,joinAuthorized:false}:null;
async function readLatest(db,a){return db.prepare("SELECT * FROM room_access_policy_drafts WHERE league_id=? AND season_id=? AND policy_id=? ORDER BY revision DESC LIMIT 1").bind(a.leagueId,a.seasonId,a.policyId).first();}
export async function readRoomAccessDraft(db,a){
 await authorize(db,a);const g=await generation(db,a.leagueId),r=await readLatest(db,a);
 if(g!==await generation(db,a.leagueId))fail("room_access_draft_conflict");
 return {generation:g,revision:r?.revision??0,latest:decode(r)};
}
export async function recordRoomAccessDraft(db,a,{now=Math.floor(Date.now()/1000)}={}){
 await authorize(db,a);const i=a.input;
 if(i?.confirm!==true||!int(i.expectedRevision,0)||!int(i.expectedGeneration,0)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_room_access_draft");
 const policy={leagueId:a.leagueId,policyId:a.policyId,revision:i.expectedRevision+1,...normalizeRoomAccessDraft(i.policy)};
 try{await db.prepare("INSERT INTO room_access_policy_drafts(league_id,season_id,policy_id,revision,policy_json,expected_generation,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.seasonId,a.policyId,policy.revision,JSON.stringify(policy),i.expectedGeneration,a.actorTmidNumber,i.reason.trim(),now).run();}
 catch(e){if(String(e?.message??"").includes("room_access_draft_conflict")||String(e?.message??"").includes("UNIQUE constraint"))fail("room_access_draft_conflict");throw e;}
 return decode(await db.prepare("SELECT * FROM room_access_policy_drafts WHERE league_id=? AND season_id=? AND policy_id=? AND revision=?").bind(a.leagueId,a.seasonId,a.policyId,policy.revision).first());
}
// Derive racer field and map order from the stored, hash-verified frozen plan.
// No caller-supplied accounts, join link, approval flags or provider evidence.
export async function previewFrozenScrimRoomAccess(db,a){
 await authorize(db,a);if(!key(a.scrimId)||!int(a.policyRevision,1))fail("invalid_room_access_draft_scope");
 const g=await generation(db,a.leagueId),r=await readLatest(db,a);
 if(!r||r.revision!==a.policyRevision)fail("room_access_draft_conflict");
 const p=decode(r).policy,f=await readFrozenScrimPlan(db,{leagueId:a.leagueId,scrimId:a.scrimId});
 const s=await db.prepare("SELECT season_id,status,policy FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.scrimId).first();
 if(!f||!s||s.status!=="collecting"||s.season_id!==a.seasonId||f.plan.seasonId!==a.seasonId||p.purpose!=="scrim"||p.classification!==s.policy||p.classification!==f.plan.policy)fail("room_access_draft_conflict");
 const sides={A:f.plan.participants.filter(x=>x.side==="A"),B:f.plan.participants.filter(x=>x.side==="B")};
 const accounts=f.plan.participants.map(x=>x.accountId);
 if(sides.A.length!==p.racersPerSide||sides.B.length!==p.racersPerSide||accounts.some(x=>!key(x))||new Set(accounts.map(x=>x.toLowerCase())).size!==accounts.length)fail("room_access_draft_field_conflict");
 // Recheck active player identity at preview time. Current moderation and admission still require authorization. The frozen
 // plan is historical evidence, not a current join authorization.
 const ids=f.plan.participants.map(x=>x.tmidNumber);
 const rows=(await db.prepare("SELECT tmid_number,tm_account_id,membership_status FROM player_records WHERE league_id=? AND tmid_number IN ("+ids.map(()=>"?").join(",")+")").bind(a.leagueId,...ids).all()).results??[];
 if(f.plan.participants.some(x=>!rows.some(y=>y.tmid_number===x.tmidNumber&&y.tm_account_id===x.accountId&&y.membership_status==="active")))fail("room_access_draft_field_conflict");
 if(g!==await generation(db,a.leagueId))fail("room_access_draft_conflict");
 return {leagueId:a.leagueId,seasonId:a.seasonId,scrimId:a.scrimId,generation:g,policy:p,scopeToken:f.sha256,orderedMapUids:f.plan.maps.map(x=>x.uid),racers:f.plan.participants.map(({tmidNumber,accountId,side})=>({tmidNumber,accountId,side})),spectatorAccountIds:[],issues:["policy_not_adopted","provider_contract_uncommissioned","current_admission_authorization_required","spectator_authorization_uncommissioned"],providerWriteAllowed:false,joinAuthorized:false,competitiveCreditAllowed:false};
}
