import {getActiveStaffAssignments,hasLeagueAdminAuthority,positionRank} from "./staff-access.js";

export const departmentTicketsEnabled=env=>env?.ZENITH_DEPARTMENT_TICKETS_ENABLED==="true";
export const DEPARTMENT_TICKET_TAGS=Object.freeze([
 ["general","General Staff",[]],["dev","Dev",["development"]],["moderation","Moderation",["mod"]],
 ["mapping","Mapping",["maps"]],["media","Media",[]],["numbers","Numbers (Stats)",["stats","statistics"]],
 ["events","Events",["event"]],
].map(([id,label,aliases])=>Object.freeze({id,label,departmentKey:id,aliases:Object.freeze(aliases)})));
export function departmentTag(id){return DEPARTMENT_TICKET_TAGS.find(t=>t.id===id)??null;}
export function canonicalTicketDepartment(value){
 const key=String(value??"").trim().toLowerCase();
 return DEPARTMENT_TICKET_TAGS.find(t=>t.id===key||t.aliases.includes(key))?.id??null;
}
export function canAccessTicketDepartment(assignments,department,isAdmin=false){
 const target=departmentTag(department);
 return !!target&&(isAdmin||assignments.some(a=>a.scopeType==="league"&&positionRank(a.position)>=1&&
 (target.id==="general"||canonicalTicketDepartment(a.department)===target.id)));
}
export async function canAccessDepartmentTicket(db,leagueId,actor,department){
 const [assignments,admin]=await Promise.all([getActiveStaffAssignments(db,leagueId,actor),hasLeagueAdminAuthority(db,leagueId,actor)]);
 return canAccessTicketDepartment(assignments,department,admin);
}
export async function departmentStaffIds(db,leagueId,department,now=Math.floor(Date.now()/1000)){
 const target=departmentTag(department);
 if(!target)throw Error("invalid_ticket_department");
 const result=await db.prepare("SELECT DISTINCT p.discord_user_id,sa.department,sa.position FROM staff_assignments sa JOIN player_records p ON p.league_id=sa.league_id AND p.tmid_number=sa.tmid_number WHERE sa.league_id=? AND sa.scope_type='league' AND sa.status='active' AND sa.starts_at<=? AND (sa.ends_at IS NULL OR sa.ends_at>?)").bind(leagueId,now,now).all();
 const admins=await db.prepare("SELECT DISTINCT p.discord_user_id FROM league_admins la JOIN player_records p ON p.league_id=la.league_id AND p.tmid_number=la.tmid_number WHERE la.league_id=? AND la.status='active'").bind(leagueId).all();
 const ids=[...(result.results??[]).filter(r=>canAccessTicketDepartment([{scopeType:"league",department:r.department,position:r.position}],department)),...(admins.results??[])].map(r=>String(r.discord_user_id??"")).filter(id=>/^\d{5,32}$/.test(id));
 return [...new Set(ids)];
}
