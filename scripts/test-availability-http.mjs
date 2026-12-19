import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {handleAvailability} from "../backend/api/src/scheduling/availability-http.js";

const now=1797642000,start=Math.ceil(now/1800)*1800,week={key:"week-1",kind:"regular",startsAt:start,endsAt:start+7*86400};
const ids=n=>"1000000000000000"+n;
function setup(){
 const sql=new DatabaseSync(":memory:");
 for(const name of ["0001_ops_control","0002_player_registry","0003_ticketing","0004_beta_operations","0021_season_calendar","0116_division_captain_assignments","0117_player_week_availability"]){
  sql.exec(readFileSync(new URL("../backend/api/migrations/"+name+".sql",import.meta.url),"utf8"));
 }
 // Read-only policy/roster fixture: use the real table definitions; omit
 // unrelated competition-write triggers (covered by their own suites).
 sql.exec(readFileSync(new URL("../backend/api/migrations/0043_season_competition_policy.sql",import.meta.url),"utf8").split("CREATE TRIGGER")[0]);
 for(const n of [10,11,12,13,14,15,16]){
  sql.prepare(`INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,membership_status,created_at,updated_at)
  VALUES('Zenith',?,?,?,?,?,?,?,'active',?,?)`).run(n,ids(n),"p"+n,"P"+n,"https://trackmania.io/player/"+n,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa"+n,ids(n),now,now);
 }
 sql.prepare("INSERT INTO seasons(league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES('Zenith','beta','Beta','active',10,?,?)").run(now,now);
 for(const team of ["home","away"])sql.prepare("INSERT INTO franchises(league_id,franchise_key,display_name,status,created_by_tmid_number,created_at,updated_at) VALUES('Zenith',?,?,'active',10,?,?)").run(team,team,now,now);
 for(const [n,team,position,season,division] of [[10,"home","gm",null,null],[11,"home","captain","beta","Gold"],[12,"home","captain","beta","Silver"],[13,"home","agm",null,null],[14,"away","gm",null,null]]){
  sql.prepare(`INSERT INTO franchise_staff_assignments(assignment_id,league_id,tmid_number,franchise_key,position,is_temporary,starts_at,status,granted_by_tmid_number,created_at,updated_at,captain_season_id,captain_division)
  VALUES(?,'Zenith',?,?,?,0,?,'active',10,?,?,?,?)`).run("a"+n,n,team,position,now-1,now,now,season,division);
 }
 for(const n of [15,16])sql.prepare(`INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,assigned_by_tmid_number,created_at,updated_at)
 VALUES(?,'Zenith','beta','home',?,'player','active',?,10,?,?)`).run("m"+n,n,now-1,now,now);
 sql.prepare("INSERT INTO season_calendar_revisions VALUES('Zenith','beta',1,?,10,?)").run(JSON.stringify({weeks:[week]}),now);
 sql.prepare("INSERT INTO season_competition_policies VALUES('Zenith','beta',1,?,?,10,'fixture',?)").run(now-1,JSON.stringify({divisions:["Gold","Silver"]}),now);
 sql.prepare("INSERT INTO season_division_rosters VALUES('Zenith','beta',1,?,1,?,10,'fixture',?)").run(now-1,JSON.stringify({groups:[{division:"Gold",franchiseKey:"home",players:[{membershipId:"m15",tmidNumber:15}]},{division:"Silver",franchiseKey:"home",players:[{membershipId:"m16",tmidNumber:16}]}]}),now);
 const db={prepare(q){return {bind(...v){return {first:async()=>sql.prepare(q).get(...v)??null,all:async()=>({results:sql.prepare(q).all(...v)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...v).changes)}})}}}}};
 const call=async(n,path="mine",body,params="")=>{
  const url=new URL("https://zenith.invalid/api/activity/availability/"+path+"?seasonId=beta&weekKey=week-1"+params);
  const response=await handleAvailability(new Request(url,{method:body===undefined?"GET":"PUT",...(body===undefined?{}:{body:JSON.stringify(body)})}),url,db,"Zenith",ids(n),{now});
  return [response.status,await response.json()];
 };
 return {sql,call};
}
const report=(slots,expectedRevision=0,calendarRevision=1)=>({slots,expectedRevision,calendarRevision});
const slot={startAt:start,state:1};
test("own report: missing vs explicit empty, no extra writes, stale revisions and calendar replacement",async()=>{
 const {sql,call}=setup();
 assert.equal((await call(15))[1].report,null);
 assert.equal((await call(15,"mine",report([])))[1].report.revision,1);
 assert.equal((await call(15,"mine",report([],1)))[1].report.revision,1);
 assert.equal((await call(15,"mine",report([slot],0)))[0],409);
 assert.equal((await call(15,"mine",report([{startAt:start+1,state:1}],1)))[0],400);
 assert.equal((await call(15,"mine",report([slot],1)))[1].report.revision,2);
 assert.equal((await call(16))[1].report,null);
 sql.prepare("INSERT INTO season_calendar_revisions VALUES('Zenith','beta',2,?,10,?)").run(JSON.stringify({weeks:[week]}),now);
 assert.equal((await call(15,"mine",report([slot],2)))[0],409);
 assert.equal((await call(15))[1].report,null);
 assert.equal((await call(15,"mine",report([],0,2)))[0],200);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM player_week_availability").get().n,2);
 const concurrent=await Promise.all([call(16,"mine",report([],0,2)),call(16,"mine",report([slot],0,2))]);
 assert.deepEqual(concurrent.map(x=>x[0]).sort(),[200,409]);
});
test("heatmap: own tier, GM all tiers, AGM read-only, no opposing or unrelated access",async()=>{
 const {sql,call}=setup();
 await call(15,"mine",report([slot]));await call(16,"mine",report([slot]));
 const gold="&franchiseKey=home&division=Gold",silver="&franchiseKey=home&division=Silver";
 for(const n of [10,11,13]){
  const [status,data]=await call(n,"team",undefined,gold);
  assert.equal(status,200);assert.equal(data.cells[0].available,1);assert.equal(data.roster.length,1);
  assert.equal(data.canConfirmTeamAvailability,n!==13);
 }
 for(const n of [12,14,15])assert.equal((await call(n,"team",undefined,gold))[0],403);
 assert.equal((await call(10,"team",undefined,silver))[0],200);
 assert.equal((await call(12,"team",undefined,silver))[0],200);
 sql.prepare("UPDATE season_roster_memberships SET status='ended',left_at=? WHERE membership_id='m15'").run(now);
 assert.equal((await call(10,"team",undefined,gold))[1].cells[0].available,0);
});
