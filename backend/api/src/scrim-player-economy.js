import {readEligibilityPanel} from "./eligibility-panel.js";
import {readPublicSalary} from "./player-salary.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const identity=(db,a)=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId).first();
const season=(db,a)=>db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(a.leagueId,a.seasonId).first();
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
// Self only; no Elo query, no alternative scoring or eligibility decision.
// Salary is the assigned season value, not the match-effective cap snapshot.
export async function readPlayerEconomySummary(db,a,{now=Math.floor(Date.now()/1000)}={}){
 if(!key(a.leagueId)||!key(a.seasonId)||a.division!==null&&!key(a.division)||!pos(a.tmidNumber)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["production","testing"].includes(a.environment)||!pos(now))fail("invalid_player_economy_scope");
 if(a.environment==="testing"&&a.seasonId!=="sandbox-weekend"||!await identity(db,a))fail("player_economy_not_found");
 const g=await generation(db,a.leagueId),s=await season(db,a);
 if(!s||!["registration","active"].includes(s.status)||s.ends_at!=null&&s.ends_at<=now)fail("player_economy_not_found");
 const args={leagueId:a.leagueId,seasonId:a.seasonId,division:a.division,scope:"player",access:{actorTmidNumber:a.tmidNumber,isAdmin:false,franchiseAssignments:[]},asOf:now};
 const panel=await readEligibilityPanel(db,args);
 const readSalary=()=>readPublicSalary(db,{leagueId:a.leagueId,seasonId:a.seasonId,tmidNumber:a.tmidNumber},{asOf:now});
 const salary=await readSalary();
 const rows=panel.groups.flatMap(g=>g.players);
 if(rows.some(r=>r.tmidNumber!==a.tmidNumber)||panel.divisions.length>32||panel.divisions.some(d=>!key(d)))fail("player_economy_context_changed");
 const row=rows.length===1&&panel.status==="ready"?rows[0]:null,p=row?.candidate;
 const official=row&&panel.decision?.officialSource==="reviewed_window"?{eligible:row.eligible,competitiveClearance:row.competitiveClearance,eligibleThrough:row.eligibleThrough,daysRemaining:row.daysRemaining,warning:row.warning}:null;
 // Clearance remains a separate reviewed-state fact, never a scrim preview.
 const candidate=p?{status:p.status,activePoints:p.activePoints,requiredPoints:p.requiredPoints,pointsNeeded:p.pointsNeeded,qualifyingScrims:p.qualifyingScrims,pendingScrims:p.pendingScrims,eligibleThrough:p.eligibleThrough,daysRemaining:p.daysRemaining,warning:p.warning,nextExpiration:p.nextExpiration?{expiresDate:p.nextExpiration.expiresDate,points:p.nextExpiration.points}:null}:null;
 if(g!==await generation(db,a.leagueId)||JSON.stringify(s)!==JSON.stringify(await season(db,a))||JSON.stringify(salary)!==JSON.stringify(await readSalary())||!await identity(db,a))fail("player_economy_context_changed");
 return {schema:"zenith.player-economy-summary.v1",seasonId:a.seasonId,division:a.division,tmidNumber:a.tmidNumber,asOf:now,divisions:panel.divisions,status:rows.length>1?"ambiguous_roster":panel.status,official,candidate,salary:salary.entry?.salary??null,automaticDecisionAllowed:false,scrimSourceCommissioned:false,eloVisibility:"private",liveRatingApplicationAvailable:false};
}
