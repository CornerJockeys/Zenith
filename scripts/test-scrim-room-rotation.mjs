import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {registerScrimSession,closeScrimSessionWithRoomFence} from "../backend/api/src/scrim-session-coordinator.js";
import {confirmScrimActivation} from "../backend/api/src/scrim-plan-activation.js";
import {allocateScrimRoom,handleScrimRoomPoolAdmin} from "../backend/api/src/scrim-room-pool.js";
import {readFrozenScrimPlan,normalizeScrimPlanRequest} from "../backend/api/src/scrim-frozen-plan.js";
import {archiveScrimRecording,parsePendingScrimRecordings} from "../backend/api/src/scrim-recording-intake.js";
import {readScrimReconciliation} from "../backend/api/src/scrim-reconciliation.js";

const leagueId="Zenith",seasonId="season-one",now=Math.floor(Date.now()/1000);
const discord=id=>String(100000000000000000n+BigInt(id));
const account=id=>"00000000-0000-4000-8000-"+String(id).padStart(12,"0");
const participants=ids=>ids.map((id,i)=>({tmidNumber:id,discordUserId:discord(id),side:"ABCD"[i]}));
const plan=ids=>({sidePolicyVersion:"ffa-slot-order-v1",participants:participants(ids),maps:[],roomPolicy:{kind:"room-rotation-v1",mapCount:3}});
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../backend/api/migrations/",import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort()){
  try{sql.exec(readFileSync(new URL(file,dir),"utf8"));}catch(e){throw Error(file,{cause:e});}
 }
 const db={prepare(q){return {bind(...args){return {
  async first(){return sql.prepare(q).get(...args)??null},
  async all(){return {results:sql.prepare(q).all(...args)}},
  async run(){return {meta:sql.prepare(q).run(...args)}}
 }}}},async batch(stmts){sql.exec("BEGIN");try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec("COMMIT");return r;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 for(let id=1;id<=9;id++)sql.prepare("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,created_at,updated_at,membership_status) VALUES(?,?,?,?,?,?,?,?,?,?,'active')")
 .run(leagueId,id,discord(id),"Discord "+id,"Driver "+id,"https://trackmania.io/#/player/"+account(id),account(id),discord(9),now-100,now-100);
 sql.prepare("INSERT INTO seasons(league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES(?,?,?,'active',?,?,?)")
 .run(leagueId,seasonId,"Season",9,now-100,now-100);
 const objects=new Map(),bucket={async head(k){return objects.get(k)??null},async get(k){return objects.get(k)??null},async put(k,b,o){
  if(objects.has(k))return null;const bytes=new Uint8Array(b instanceof ArrayBuffer?b.slice(0):b.slice().buffer);
  const obj={size:bytes.byteLength,customMetadata:{...o.customMetadata},arrayBuffer:async()=>bytes.slice().buffer};objects.set(k,obj);return obj;
 }};
 return {sql,db,bucket};
}
async function room(db,id,enabled=true){
 return handleScrimRoomPoolAdmin(new Request("https://example.test",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({serverLogin:id,roomName:"Room "+id,enabled})}),db,leagueId,9);
}
async function session(db,scrimId,ids,time){
 const input={leagueId,scrimId,seasonId,queueKey:"pilot",policy:"development",participantTmids:ids,plan:plan(ids)};
 const reg=await registerScrimSession(db,input,{now:time,allowRoomPilot:true,requireFfaConfig:true});
 assert.deepEqual(await registerScrimSession(db,input,{now:time,allowRoomPilot:true,requireFfaConfig:true}),reg);
 await confirmScrimActivation(db,{leagueId,scrimId,planSha256:reg.planSha256,startedAt:time+1},{now:time+2});
 return reg;
}
async function close(db,scrimId){
 return closeScrimSessionWithRoomFence(db,{leagueId,scrimId,roomFence:{planId:null,revision:0,requestId:null}});
}
test("room pilot requires explicit production permission and four individual slots",async()=>{
 const f=fixture();try{
  const input={leagueId,scrimId:"one",seasonId,queueKey:"pilot",policy:"development",participantTmids:[1,2,3,4],plan:plan([1,2,3,4])};
  await assert.rejects(registerScrimSession(f.db,input,{now}),/scrim_ffa_not_enabled/);
  assert.throws(()=>normalizeScrimPlanRequest({...input.plan,roomPolicy:{kind:"room-rotation-v1",mapCount:2}},[1,2,3,4]),/invalid_scrim_plan/);
  assert.throws(()=>normalizeScrimPlanRequest({...input.plan,participants:participants([1,2,3,4]).map(p=>({...p,side:"A"}))},[1,2,3,4]),/invalid_scrim_plan/);
  await assert.rejects(registerScrimSession(f.db,{...input,queueKey:"other"},{now,allowRoomPilot:true}),/scrim_ffa_not_enabled/);
  await session(f.db,"one",[1,2,3,4],now);
  const frozen=await readFrozenScrimPlan(f.db,{leagueId,scrimId:"one"});
  assert.deepEqual(frozen.plan.maps,[]);assert.equal(frozen.plan.roomPolicy.mapCount,3);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM scrim_validity_bindings").get().n,0);
  assert.equal((await allocateScrimRoom(f.db,{leagueId,scrimId:"one"},now+3)).state,"waiting");
 }finally{f.sql.close();}
});
test("allocates free rooms using each racer's last three assignments and retains history",async()=>{
 const f=fixture();try{
  for(const id of ["a","b","c","d"])assert.equal((await room(f.db,id)).status,200);
  assert.equal((await room(f.db,"bad login")).status,400);
  const ids=[1,2,3,4],other=[5,6,7,8];
  for(const [i,expected] of ["a","b","c","d","a"].entries()){
   const id="s"+i,t=now+i*10;
   await session(f.db,id,ids,t);
   const allocation=await allocateScrimRoom(f.db,{leagueId,scrimId:id},t+3);
   assert.equal(allocation.room.serverLogin,expected);
   assert.deepEqual(await allocateScrimRoom(f.db,{leagueId,scrimId:id},t+4),allocation);
   await close(f.db,id);
  }
  await session(f.db,"other",other,now+60);
  assert.equal((await allocateScrimRoom(f.db,{leagueId,scrimId:"other"},now+63)).room.serverLogin,"a");
  await session(f.db,"busy",ids,now+70);
  assert.equal((await allocateScrimRoom(f.db,{leagueId,scrimId:"busy"},now+73)).room.serverLogin,"b");
  for(const id of ["b","c","d"])await room(f.db,id,false);
  await session(f.db,"waiting",ids,now+80);
  assert.equal((await allocateScrimRoom(f.db,{leagueId,scrimId:"waiting"},now+83)).state,"waiting");
  await close(f.db,"other");
  assert.equal((await allocateScrimRoom(f.db,{leagueId,scrimId:"waiting"},now+84)).room.serverLogin,"a");
  assert.equal(f.sql.prepare("SELECT count(*) n FROM scrim_manual_room_contexts").get().n,8);
 }finally{f.sql.close();}
});
test("three unapproved maps can be submitted in parts and reconciled without credit",async()=>{
 const f=fixture();try{
  await room(f.db,"a");await session(f.db,"one",[1,2,3,4],now);
  await allocateScrimRoom(f.db,{leagueId,scrimId:"one"},now+3);
  const players=[1,2,3,4].map(id=>({name:"Driver "+id,login:account(id),team:0,finished:true,dnf:false,roundPoints:5-id,points:5-id,bestTime:1000+id}));
  let serial=0;
  for(const actor of [1,2])for(const [index,uid] of ["map-x","map-y","map-z"].entries()){
   const end=100+index*10;
   const raw={name:"export",sessionId:"one",maps:[{uid,name:uid,rounds:[{endTime:end,isOnPodium:false,players},{endTime:end+1,isOnPodium:true,players}]}]};
   const uploadUuid="10000000-0000-4000-8000-"+String(++serial).padStart(12,"0");
   await archiveScrimRecording(f.db,f.bucket,{leagueId,scrimId:"one",actorTmid:actor,discordUserId:discord(actor),uploadUuid,source:"manual",bytes:new TextEncoder().encode(JSON.stringify(raw)).buffer});
  }
  await close(f.db,"one");
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,6);
  const report=await readScrimReconciliation(f.db,f.bucket,{leagueId,scrimId:"one",scoringSelection:[]});
  assert.deepEqual(report.fragmentAssembly.map(x=>x.status),["assembled","assembled"]);
  assert.equal(report.frozenPlan.roomPolicy.mapCount,3);
  assert.equal(report.competitiveCreditAllowed,false);
  assert.ok(report.scoringPreview.blockers.includes("scrim_room_scoring_uncommissioned"));
  assert.ok(!report.findings.some(x=>x.code==="scrim_plan_map_order_mismatch"));
 }finally{f.sql.close();}
});

test("room map lists are optional, audited and snapshotted on assignment",async()=>{
 const {readScrimRoomMapSnapshot,readScrimRoomPool}=await import("../backend/api/src/scrim-room-pool.js");
 const f=fixture();try{
  const maps=[1,2,3].map(i=>({uid:"uid-"+i,name:"Map "+i}));
  const edit=async body=>handleScrimRoomPoolAdmin(new Request("https://example.test",{
   method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
  }),f.db,leagueId,9);
  const base={serverLogin:"a",roomName:"Room a",enabled:true};
  assert.equal((await edit({...base,maps:maps.slice(0,2)})).status,400);
  assert.equal((await edit({...base,maps:[maps[0],maps[0],maps[2]]})).status,400);
  assert.equal((await edit({...base,maps})).status,200);
  assert.equal((await edit({...base,roomName:"Room renamed"})).status,200);
  assert.deepEqual((await readScrimRoomPool(f.db,leagueId))[0].maps,maps);
  await session(f.db,"one",[1,2,3,4],now);
  await allocateScrimRoom(f.db,{leagueId,scrimId:"one"},now+3);
  assert.deepEqual(await readScrimRoomMapSnapshot(f.db,{leagueId,scrimId:"one"}),maps);
  const {readScrimParticipantContext}=await import("../backend/api/src/scrim-participant-context.js");
  const context=await readScrimParticipantContext(f.db,{leagueId,scrimId:"one",tmidNumber:1,discordUserId:discord(1),environment:"production"});
  assert.deepEqual(context.roomMaps,maps);
  const next=maps.map(m=>({...m,uid:m.uid+"-next"}));
  assert.equal((await edit({...base,maps:next})).status,200);
  assert.deepEqual(await readScrimRoomMapSnapshot(f.db,{leagueId,scrimId:"one"}),maps);
  await close(f.db,"one");
  await session(f.db,"two",[1,2,3,4],now+10);
  await allocateScrimRoom(f.db,{leagueId,scrimId:"two"},now+13);
  assert.deepEqual(await readScrimRoomMapSnapshot(f.db,{leagueId,scrimId:"two"}),next);
  assert.equal((await edit({...base,maps:null})).status,200);
  assert.equal((await readScrimRoomPool(f.db,leagueId))[0].maps,null);
  assert.throws(()=>f.sql.prepare("UPDATE scrim_room_map_snapshots SET maps_json='[]'").run(),/immutable/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM ops_audit_events WHERE event_type='admin.scrim_room_pool.changed'").get().n,4);
 }finally{f.sql.close();}
});
