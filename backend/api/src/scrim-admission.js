import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
const discordId=x=>typeof x==="string"&&/^\d{5,32}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function resolveScrimIdentity(db,{leagueId,discordUserId}){
 if(!discordId(discordUserId))throw Error("invalid_scrim_identity");
 const p=await getPlayerIdentityByDiscord(db,leagueId,discordUserId);
 if(!p)return null;
 // Stable TMID, not a display name or Trackmania account identifier.
 // Division assignment is not inferred from franchise membership.
 return {tmid:p.tmid,accountId:p.tmAccountId,tmName:p.tmName,discordId:p.discordUserId,membershipStatus:p.membershipStatus,division:null};
}
export async function checkScrimAdmission(db,{leagueId,seasonId,queueKey,participants},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(seasonId)||!key(queueKey)||!positive(now)||!Array.isArray(participants)||!participants.length||participants.length>64||
 participants.some(p=>!p||!positive(p.tmidNumber)||!discordId(p.discordUserId))||
 new Set(participants.map(p=>p.tmidNumber)).size!==participants.length||new Set(participants.map(p=>p.discordUserId)).size!==participants.length)throw Error("invalid_scrim_participants");
 const season=await db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first();
 if(!season||!["registration","active"].includes(season.status)||season.ends_at!=null&&season.ends_at<=now)throw Error("scrim_season_unavailable");
 const ids=participants.map(p=>p.tmidNumber);
 const [records,restrictions]=await Promise.all([
 db.prepare("SELECT tmid_number,discord_user_id,tm_account_id,membership_status FROM player_records WHERE league_id=? AND tmid_number IN ("+ids.map(()=>"?").join(",")+")").bind(leagueId,...ids).all(),
 readModerationRestrictions(db,{leagueId,tmidNumbers:ids,asOf:now,activity:"scrims"})
 ]);
 const byId=new Map((records.results??[]).map(p=>[Number(p.tmid_number),p]));
 const byRestriction=new Map(restrictions.map(p=>[p.tmidNumber,p.moderationActive]));
 const decisions=participants.map(p=>{
  const r=byId.get(p.tmidNumber);
  const code=!r||r.discord_user_id!==p.discordUserId||typeof r.tm_account_id!=="string"||!r.tm_account_id.trim()?"identity_unconfirmed":r.membership_status!=="active"?"membership_inactive":byRestriction.get(p.tmidNumber)!==false?"scrim_restricted":null;
  return {tmidNumber:p.tmidNumber,allowed:code===null,code};
 });
 return {seasonId,queueKey,checkedAt:now,allowed:decisions.every(x=>x.allowed),participants:decisions};
}
