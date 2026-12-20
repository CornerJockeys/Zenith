import test from "node:test";
import assert from "node:assert/strict";
import {DEPARTMENT_TICKET_TAGS,departmentTag,departmentTicketsEnabled,canAccessTicketDepartment} from "../backend/api/src/ticket-departments.js";
import {reconcileTicketThread} from "../backend/api/src/ticket-thread-membership.js";
test("department categories, aliases and ordinary members; scope and admin boundaries",()=>{
 const a=(department,scopeType="league",position="member")=>({department,scopeType,position});
 assert.equal(DEPARTMENT_TICKET_TAGS.length,7);
 assert.equal(departmentTag("invalid"),null);
 assert.equal(departmentTicketsEnabled({}),false);
 assert.equal(departmentTicketsEnabled({ZENITH_DEPARTMENT_TICKETS_ENABLED:"true"}),true);
 assert.equal(canAccessTicketDepartment([a("development")],"dev"),true);
 assert.equal(canAccessTicketDepartment([a("stats")],"numbers"),true);
 assert.equal(canAccessTicketDepartment([a("dev")],"general"),true);
 assert.equal(canAccessTicketDepartment([a("dev")],"moderation"),false);
 assert.equal(canAccessTicketDepartment([a("dev","team")],"general"),false);
 assert.equal(canAccessTicketDepartment([a("dev","league","unknown")],"dev"),false);
 assert.equal(canAccessTicketDepartment([],"general",true),true);
});
function fixture({failDelete=false,archived=false,full=false}={}){
 const ticket={thread_id:"11111",discord_guild_id:"22222",parent_channel_id:"33333",opener_discord_user_id:"44444"};
 const current=new Set(["44444","55555","66666"]);
 const mutations=[];
 const discord=async(path,{method})=>{
  if(path==="/users/@me")return Response.json({id:"55555",bot:true});
  if(path==="/channels/11111")return Response.json({id:"11111",guild_id:"22222",parent_id:"33333",type:12,thread_metadata:{invitable:false,locked:false,archived}});
  if(path.includes("?"))return Response.json(full?Array.from({length:100},(_,i)=>({user_id:String(10000+i)})):[...current].map(user_id=>({user_id})));
  const id=path.split("/").at(-1);mutations.push(method+":"+id);
  if(method==="DELETE"){if(failDelete)return new Response(null,{status:403});current.delete(id);}
  if(method==="PUT")current.add(id);
  return new Response(null,{status:204});
 };
 return {ticket,current,mutations,discord};
}
test("transfer removes previous staff before adding new and preserves opener/bot; retry idempotent",async()=>{
 const f=fixture();
 await reconcileTicketThread(f.discord,f.ticket,["77777"]);
 assert.deepEqual(f.mutations,["DELETE:66666","PUT:77777"]);
 assert.deepEqual([...f.current].sort(),["44444","55555","77777"]);
 await reconcileTicketThread(f.discord,f.ticket,["77777"]);
 assert.equal(f.mutations.length,2);
});
test("failed revocation, archived or incomplete inventory cannot grant access",async()=>{
 for(const options of [{failDelete:true},{archived:true},{full:true}]){
  const f=fixture(options);await assert.rejects(reconcileTicketThread(f.discord,f.ticket,["77777"]));
  assert.equal(f.mutations.some(m=>m.startsWith("PUT")),false);
 }
});
test("changed authority prevents new access",async()=>{
 const f=fixture();let calls=0;
 await assert.rejects(reconcileTicketThread(f.discord,f.ticket,["77777"],async()=>{if(++calls===2)throw Error("changed");}));
 assert.deepEqual(f.mutations,["DELETE:66666"]);
});

import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
test("routing commit changes only the existing ticket and inbox, records audit and fences closure",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE tickets(league_id TEXT,ticket_number INTEGER,tag TEXT,status TEXT); CREATE TABLE staff_inbox_items(league_id TEXT,item_id TEXT,category TEXT,entity_type TEXT,entity_id TEXT,owner_department TEXT,status TEXT,claimed_by_tmid_number INTEGER,claimed_at INTEGER,waiting_reason TEXT,resolution_note TEXT,resolved_by_tmid_number INTEGER,resolved_at INTEGER,title TEXT,summary TEXT,updated_at INTEGER); CREATE TABLE ops_audit_events(event_id TEXT,league_id TEXT,event_type TEXT,event_at INTEGER,actor_discord_user_id TEXT,source TEXT,request_json TEXT,result_json TEXT,created_at INTEGER);");
 db.exec(readFileSync(new URL("../backend/api/migrations/0124_department_ticket_routing.sql",import.meta.url),"utf8"));
 db.exec("INSERT INTO tickets(league_id,ticket_number,tag,status) VALUES('Zenith',1,'general','open'); INSERT INTO staff_inbox_items(league_id,item_id,entity_type,entity_id,owner_department,status,claimed_by_tmid_number) VALUES('Zenith','ticket:1','ticket','1','general','claimed',12);");
 assert.throws(()=>db.exec("UPDATE tickets SET tag='dev'"));
 db.exec("UPDATE tickets SET pending_tag='dev',routing_actor_discord_id='12345'");
 assert.throws(()=>db.exec("UPDATE tickets SET status='closed'"));
 assert.throws(()=>db.exec("UPDATE staff_inbox_items SET status='resolved'"));
 db.exec("UPDATE tickets SET tag=pending_tag,pending_tag=NULL,routing_revision=routing_revision+1");
 assert.equal(db.prepare("SELECT owner_department FROM staff_inbox_items").get().owner_department,"dev");
 assert.equal(db.prepare("SELECT status FROM staff_inbox_items").get().status,"open");
 assert.equal(db.prepare("SELECT claimed_by_tmid_number FROM staff_inbox_items").get().claimed_by_tmid_number,null);
 assert.equal(db.prepare("SELECT count(*) n FROM tickets").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM ops_audit_events").get().n,1);
 db.close();
});
