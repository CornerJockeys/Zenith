import {TICKETING_CONFIG} from "./discord-platform.js";
import {departmentTag,departmentTicketsEnabled,departmentStaffIds,canAccessDepartmentTicket} from "./ticket-departments.js";
import {getTicket} from "./ticket-records.js";
import {discordFetch} from "./ticket-interactions.js";
import {getActiveStaffAssignments,hasLeagueAdminAuthority,canAccessDepartmentItem} from "./staff-access.js";

const reply=(error,status)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
const now=()=>Math.floor(Date.now()/1000);

async function staffMayTransfer(db,league,actor,tag){
 if(departmentTag(tag))return canAccessDepartmentTicket(db,league,actor,tag);
 const legacy=TICKETING_CONFIG.tags.find(t=>t.id===tag);
 if(!legacy)return false;
 const [assignments,admin]=await Promise.all([getActiveStaffAssignments(db,league,actor),hasLeagueAdminAuthority(db,league,actor)]);
 return canAccessDepartmentItem(assignments.filter(a=>a.scopeType==="league"),legacy.departmentKey??legacy.id,"member",admin);
}

import {reconcileTicketThread} from "./ticket-thread-membership.js";
export async function transferDepartmentTicket(request,env,db,league,actor,number){
 if(!departmentTicketsEnabled(env))return reply("department_tickets_disabled",404);
 let body;try{body=await request.json();}catch{return reply("invalid_json",400);}
 const target=departmentTag(body?.department);
 const revision=body?.expectedRevision;
 if(!target||!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(number)||number<1)return reply("invalid_ticket_transfer",400);
 const ticket=await getTicket(db,league,number);
 if(!ticket||!(await staffMayTransfer(db,league,actor,ticket.tag)))return reply("ticket_not_found",404);
 if(ticket.status!=="open"||!ticket.thread_id||ticket.routing_revision!==revision||ticket.tag===target.id||
 (ticket.pending_tag&&ticket.pending_tag!==target.id))return reply("ticket_transfer_conflict",409);
 const inbox=await db.prepare("SELECT item_id FROM staff_inbox_items WHERE league_id=? AND item_id=? AND entity_type='ticket' AND category='tickets' AND status<>'resolved'").bind(league,"ticket:"+number).first();
 if(!inbox)return reply("ticket_inbox_unavailable",409);
 const staff=await departmentStaffIds(db,league,target.id);
 if(!staff.length||staff.length>90)return reply("ticket_destination_staff_unavailable",409);
 const token=crypto.randomUUID(),started=now();
 const lock=await db.prepare("UPDATE tickets SET pending_tag=?,routing_token=?,routing_lease_until=?,routing_actor_discord_id=? WHERE league_id=? AND ticket_number=? AND status='open' AND tag=? AND routing_revision=? AND routing_lease_until<=? AND (pending_tag IS NULL OR pending_tag=?)").bind(target.id,token,started+1800,actor,league,number,ticket.tag,revision,started,target.id).run();
 if(lock.meta?.changes!==1)return reply("ticket_transfer_busy",409);
 try{
  const verify=async()=>{
   const row=await getTicket(db,league,number);
   const active=await departmentStaffIds(db,league,target.id);
   if(row?.routing_token!==token||row.routing_lease_until<=now()||
    !(await staffMayTransfer(db,league,actor,ticket.tag))||
    JSON.stringify([...active].sort())!==JSON.stringify([...staff].sort()))throw Error("ticket_transfer_authority_changed");
  };
  await reconcileTicketThread((p,i)=>discordFetch(env,p,i),ticket,staff,verify);
  const commit=await db.prepare("UPDATE tickets SET tag=pending_tag,pending_tag=NULL,routing_revision=routing_revision+1,routing_token=NULL,routing_lease_until=0,routing_actor_discord_id=NULL WHERE league_id=? AND ticket_number=? AND status='open' AND routing_token=? AND routing_lease_until>? AND routing_revision=?").bind(league,number,token,now(),revision).run();
  if(commit.meta?.changes!==1)throw Error("ticket_transfer_commit_conflict");
  return Response.json({status:"ok",ticketNumber:number,department:target.id,revision:revision+1},{headers:{"Cache-Control":"no-store"}});
 }catch{
  // Keep pending target durable. Retry reconciles the same private thread.
  return reply("ticket_transfer_pending_retry_same_department",409);
 }finally{
  await db.prepare("UPDATE tickets SET routing_token=NULL,routing_lease_until=0 WHERE league_id=? AND ticket_number=? AND routing_token=?").bind(league,number,token).run().catch(()=>null);
 }
}
