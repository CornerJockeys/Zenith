import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {lookupDiscordPlayer,refreshDiscordNickname,deferDiscordNickname,playerInteractionScope} from "../backend/api/src/discord-player-identity.js";
import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";
import {execFileSync} from "node:child_process";
const actor="100000000000000077",other="100000000000000078",account="77777777-7777-4777-8777-777777777777";
function setup(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER)");
 const insert=sql.prepare("INSERT INTO player_records VALUES(?,?,?,?,?,?,?,?,?,?)");
 insert.run("Zenith",7,actor,"old name","OldDriver",account,"https://trackmania.io/#/player/"+account,"inactive",1,1);
 insert.run("Other",7,actor,"other name","OtherLeague",account,"https://trackmania.io/#/player/"+account,"active",1,1);
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}})}}}}};
 return {sql,env:{OPS_CONTROL_DB:db,DISCORD_BOT_TOKEN:"fixture-token"}};
}
test("private identity projection and exclusive lookup selector",async()=>{
 const {env}=setup(),db=env.OPS_CONTROL_DB;
 for(const args of [{},{user:actor},{tmid:"tm7"}])assert.deepEqual(await lookupDiscordPlayer(db,"Zenith",actor,args),{tmid:"TM7",tmName:"OldDriver"});
 for(const args of [{tmid:"TM9007199254740999"},{tmid:"TM7",user:actor},{user:other}])assert.ok((await lookupDiscordPlayer(db,"Zenith",actor,args)).error);
 assert.deepEqual(await lookupDiscordPlayer(db,"Other",actor),{tmid:"TM7",tmName:"OtherLeague"});
});
test("nickname refresh preserves inactive membership and exact self target",async()=>{
 const {sql,env}=setup();const calls=[];
 const fetcher=async(url,init)=>{calls.push([url,init]);return url.startsWith("https://trackmania.io/")?Response.json({accountid:account,displayname:"NewDriver"}):new Response(null,{status:204});};
 assert.match(await refreshDiscordNickname(env,"Zenith",actor,"New Discord Name",fetcher),/nickname synced/);
 assert.equal(calls.length,2);assert.equal(calls[1][0],"https://discord.com/api/v10/guilds/"+LEAGUE_GUILD_ID+"/members/"+actor);
 assert.deepEqual(JSON.parse(calls[1][1].body),{nick:"NewDriver"});
 assert.deepEqual({...sql.prepare("SELECT tm_name,membership_status FROM player_records WHERE league_id='Zenith'").get()},{tm_name:"NewDriver",membership_status:"inactive"});
 assert.equal(sql.prepare("SELECT tm_name FROM player_records WHERE league_id='Other'").get().tm_name,"OtherLeague");
 assert.match(await refreshDiscordNickname(env,"Zenith",other,"Other",fetcher),/Register/);assert.equal(calls.length,2);
});
test("changed identity fails closed and Discord failure preserves refresh",async()=>{
 const {sql,env}=setup();
 let calls=0;
 const changed=async()=>{calls++;sql.prepare("UPDATE player_records SET discord_user_id=? WHERE league_id='Zenith'").run(other);return Response.json({accountid:account,displayname:"NewDriver"});};
 assert.match(await refreshDiscordNickname(env,"Zenith",actor,"Name",changed),/identity changed/);assert.equal(calls,1);
 sql.prepare("UPDATE player_records SET discord_user_id=? WHERE league_id='Zenith'").run(actor);
 const fail=async(url)=>url.startsWith("https://trackmania.io/")?Response.json({accountid:account,displayname:"NewDriver"}):new Response(null,{status:403});
 assert.match(await refreshDiscordNickname(env,"Zenith",actor,"Name",fail),/Discord denied/);
 assert.equal(sql.prepare("SELECT tm_name FROM player_records WHERE league_id='Zenith'").get().tm_name,"NewDriver");
});
test("private deferred nickname reply and scope rejection",async()=>{
 const {env}=setup();const interaction={application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,token:"fixture_token"};
 assert.ok(playerInteractionScope(interaction));
 assert.equal(playerInteractionScope({...interaction,guild_id:other}),false);
 const tasks=[],calls=[];const ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{calls.push([url,init]);return url.startsWith("https://trackmania.io/")?Response.json({accountid:account,displayname:"NewDriver"}):new Response(null,{status:204});};
 const denied=await deferDiscordNickname({...interaction,guild_id:other},env,"Zenith",{id:actor},"Name",ctx,fetcher).json();assert.equal(denied.type,4);assert.equal(tasks.length,0);
 assert.deepEqual(await deferDiscordNickname(interaction,env,"Zenith",{id:actor},"Name",ctx,fetcher).json(),{type:5,data:{flags:64}});
 await Promise.all(tasks);assert.equal(calls.length,3);assert.match(calls[2][0],/messages\/@original$/);
 assert.deepEqual(JSON.parse(calls[2][1].body).allowed_mentions,{parse:[]});
});
test("offline Worker manifest keeps registration/show and adds self nickname",()=>{
 const manifest=JSON.parse(execFileSync(process.execPath,["scripts/register-beta-commands.mjs","--dry-run"],{encoding:"utf8"}));
 for(const guild of manifest.guilds){const player=guild.commands.find(x=>x.name==="player");assert.deepEqual(player.options.map(x=>x.name),["register","show","nickname"]);assert.deepEqual(player.options[1].options.map(x=>x.name),["user","tmid"]);assert.equal(player.options[2].options,undefined);}
});
