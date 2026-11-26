import {readEligibility} from "./competition-eligibility.js";
const fail=code=>{throw Error(code)};
const pos=v=>Number.isSafeInteger(v)&&v>0;
const key=v=>typeof v==="string"&&v.trim().length>0&&v.length<=200;
const note=v=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=500;
const clock=()=>Math.floor(Date.now()/1000);
const types=["official","scrims"];
const validScope=s=>types.includes(s)||s==="both";
export async function requireSuspensionAuthority(db,leagueId,actor,now){
 if(!key(leagueId)||!pos(actor)||!pos(now))fail("invalid_suspension_request");
 const row=await db.prepare("SELECT 1 AS allowed WHERE EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active') OR EXISTS(SELECT 1 FROM staff_assignments a WHERE league_id=? AND tmid_number=? AND department='security' AND EXISTS(SELECT 1 FROM staff_departments d WHERE d.league_id=a.league_id AND d.department_key=a.department AND d.status='active') AND scope_type='league' AND status='active' AND starts_at<=? AND (ends_at IS NULL OR ends_at>?))").bind(leagueId,actor,leagueId,actor,now,now).first();
 if(!row)fail("suspension_staff_required");
}
export async function issueModerationSuspension(db,{leagueId,actorTmidNumber,input},{now=clock()}={}){
 await requireSuspensionAuthority(db,leagueId,actorTmidNumber,now);
 if(input?.confirm!==true||!pos(input.tmidNumber)||input.tmidNumber===actorTmidNumber||!validScope(input.scope)||!note(input.reason)||!pos(input.startsAt)||input.startsAt<now||!(input.endsAt===null||pos(input.endsAt)&&input.endsAt>input.startsAt))fail("invalid_suspension_request");
 const matchBased=input.matchCount!=null;
 if(matchBased&&(!pos(input.matchCount)||input.matchCount>1000||input.endsAt!==null||input.scope==="scrims"||typeof input.countNcp!=="boolean")||!matchBased&&input.countNcp!=null)fail("invalid_suspension_match_term");
 if(!await db.prepare("SELECT 1 AS found FROM player_records WHERE league_id=? AND tmid_number=?").bind(leagueId,input.tmidNumber).first())fail("suspension_player_not_found");
 const id=crypto.randomUUID();
 const issue=db.prepare("INSERT INTO competition_suspensions(suspension_id,league_id,tmid_number,scope,starts_at,ends_at,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(id,leagueId,input.tmidNumber,input.scope,input.startsAt,input.endsAt,actorTmidNumber,input.reason.trim(),now);
 if(matchBased)await db.batch([issue,db.prepare("INSERT INTO competition_suspension_match_terms(league_id,suspension_id,required_matches,count_ncp) VALUES(?,?,?,?)").bind(leagueId,id,input.matchCount,input.countNcp?1:0)]);
 else await issue.run();
 return {suspensionId:id,tmidNumber:input.tmidNumber,scope:input.scope,startsAt:input.startsAt,endsAt:input.endsAt,...(matchBased?{matchCount:input.matchCount,countNcp:input.countNcp}:{})};
}
export async function releaseModerationSuspension(db,{leagueId,actorTmidNumber,suspensionId,input},{now=clock()}={}){
 await requireSuspensionAuthority(db,leagueId,actorTmidNumber,now);
 if(!key(suspensionId)||input?.confirm!==true||!note(input.reason))fail("invalid_suspension_release");
 const s=await db.prepare("SELECT s.*,r.released_at FROM competition_suspensions s LEFT JOIN competition_suspension_releases r ON r.league_id=s.league_id AND r.suspension_id=s.suspension_id WHERE s.league_id=? AND s.suspension_id=?").bind(leagueId,suspensionId).first();
 if(!s||s.tmid_number===actorTmidNumber||s.released_at!=null||s.ends_at!=null&&s.ends_at<=now)fail("suspension_not_releasable");
 if(await db.prepare("SELECT 1 AS served FROM competition_suspension_match_terms t WHERE t.league_id=? AND t.suspension_id=? AND t.required_matches<=(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=t.league_id AND c.suspension_id=t.suspension_id AND c.recorded_at<=?)").bind(leagueId,suspensionId,now).first())fail("suspension_not_releasable");
 const w=await db.prepare("INSERT INTO competition_suspension_releases(league_id,suspension_id,actor_tmid_number,released_at,reason) VALUES(?,?,?,?,?) ON CONFLICT(league_id,suspension_id) DO NOTHING").bind(leagueId,suspensionId,actorTmidNumber,now,input.reason.trim()).run();
 if(Number(w.meta?.changes??0)!==1)fail("suspension_not_releasable");
 return {suspensionId,releasedAt:now};
}
// Half-open moderation interval. Multiple manual cases can overlap, and each
// remains independently effective until its own release/expiration.
export function isModerationSuspensionActive(s,asOf,activity){
 return types.includes(activity)&&pos(asOf)&&validScope(s.scope)&&(s.scope===activity||s.scope==="both")&&s.startsAt<=asOf&&(s.endsAt==null||asOf<s.endsAt)&&(s.releasedAt==null||asOf<s.releasedAt);
}
export function combineSuspensionState({eligibility,moderationActive}){
 const automatic=eligibility===false,manual=moderationActive===true;
 return {eligibilitySuspended:automatic,moderationSuspended:manual,suspended:automatic||manual,competitiveClearance:automatic||manual?false:eligibility===true&&moderationActive===false?true:null};
}
// No reason or staff identity in the ordinary restriction view.
export async function readModerationRestrictions(db,{leagueId,tmidNumbers,asOf=clock(),activity="official"}){
 if(!key(leagueId)||!pos(asOf)||!types.includes(activity)||!Array.isArray(tmidNumbers)||tmidNumbers.length>200||tmidNumbers.some(x=>!pos(x))||new Set(tmidNumbers).size!==tmidNumbers.length)fail("invalid_suspension_scope");
 if(!tmidNumbers.length)return [];
 const rows=(await db.prepare("SELECT s.tmid_number,count(*) AS n FROM competition_suspensions s LEFT JOIN competition_suspension_releases r ON r.league_id=s.league_id AND r.suspension_id=s.suspension_id WHERE s.league_id=? AND s.tmid_number IN ("+tmidNumbers.map(()=>"?").join(",")+") AND s.scope IN(?,'both') AND s.starts_at<=? AND (s.ends_at IS NULL OR s.ends_at>?) AND (r.released_at IS NULL OR r.released_at>?) AND NOT EXISTS(SELECT 1 FROM competition_suspension_match_terms t WHERE t.league_id=s.league_id AND t.suspension_id=s.suspension_id AND t.required_matches<=(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=t.league_id AND c.suspension_id=t.suspension_id AND c.recorded_at<=?)) GROUP BY s.tmid_number").bind(leagueId,...tmidNumbers,activity,asOf,asOf,asOf,asOf).all()).results??[];
 const count=new Map(rows.map(r=>[r.tmid_number,Number(r.n)]));
 return tmidNumbers.map(tmidNumber=>({tmidNumber,moderationActive:(count.get(tmidNumber)??0)>0,activeModerationCases:count.get(tmidNumber)??0}));
}
// The automatic component follows effective eligibility; it is not a second
// mutable punishment or a process that needs to wake up to clear expiration.
export async function readCompetitionSuspensions(db,{leagueId,seasonId,division,asOf=clock(),activity="official"}){
 const eligibility=await readEligibility(db,{leagueId,seasonId,division,asOf});
 const moderation=await readModerationRestrictions(db,{leagueId,tmidNumbers:eligibility.rows.map(r=>r.tmidNumber),asOf,activity});
 const byId=new Map(moderation.map(r=>[r.tmidNumber,r]));
 return {schema:"zenith.competition-suspensions.v1",leagueId,seasonId,division,asOf,activity,rows:eligibility.rows.map(r=>({tmidNumber:r.tmidNumber,franchiseKey:r.franchiseKey,slotKey:r.slotKey,eligible:r.eligible,...combineSuspensionState({eligibility:r.eligible,moderationActive:byId.get(r.tmidNumber)?.moderationActive}),activeModerationCases:byId.get(r.tmidNumber)?.activeModerationCases??0})),eligibilityComplete:eligibility.complete};
}
export async function listModerationSuspensions(db,{leagueId,actorTmidNumber,tmidNumber,before=null,limit=50},{now=clock()}={}){
 await requireSuspensionAuthority(db,leagueId,actorTmidNumber,now);
 if(!pos(tmidNumber)||!(before===null||pos(before?.recordedAt)&&key(before?.suspensionId))||!Number.isSafeInteger(limit)||limit<1||limit>100)fail("invalid_suspension_scope");
 const rows=(await db.prepare("SELECT s.*,r.released_at,r.actor_tmid_number AS released_by,r.reason AS release_reason,t.required_matches,t.count_ncp,(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id) AS served_matches FROM competition_suspensions s LEFT JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id LEFT JOIN competition_suspension_releases r ON r.league_id=s.league_id AND r.suspension_id=s.suspension_id WHERE s.league_id=? AND s.tmid_number=? AND (? IS NULL OR s.recorded_at<? OR (s.recorded_at=? AND s.suspension_id>?)) ORDER BY s.recorded_at DESC,s.suspension_id LIMIT ?").bind(leagueId,tmidNumber,before?.recordedAt??null,before?.recordedAt??null,before?.recordedAt??null,before?.suspensionId??null,limit+1).all()).results??[];
 const page=rows.slice(0,limit),last=page.at(-1);
 return {rows:page,truncated:rows.length>limit,nextCursor:rows.length>limit?{recordedAt:last.recorded_at,suspensionId:last.suspension_id}:null};
}

 // Freeze only non-confidential restrictions at the fixture's effective time.
 // Missing time or ambiguous roster identities are not positive clearance.
export async function readMatchModerationState(db,{leagueId,asOf,rosterRows}){
 if(!pos(asOf)||!Array.isArray(rosterRows)||!rosterRows.length||rosterRows.length>200)return null;
 const ids=rosterRows.map(r=>Number(r.tmid_number)).sort((a,b)=>a-b);
 if(ids.some(x=>!pos(x))||new Set(ids).size!==ids.length)return null;
 const rows=await readModerationRestrictions(db,{leagueId,asOf,tmidNumbers:ids,activity:"official"});
 return {asOf,rows:rows.map(({tmidNumber,moderationActive})=>({tmidNumber,moderationActive}))};
}
