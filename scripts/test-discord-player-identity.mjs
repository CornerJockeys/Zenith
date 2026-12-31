import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {lookupDiscordPlayer,refreshDiscordNickname,deferDiscordNickname,playerInteractionScope} from "../backend/api/src/discord-player-identity.js";
import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";
import {searchDiscordPlayers,discordPlayerAutocomplete,readDiscordPlayerRoster,formatDiscordPlayerRoster} from "../backend/api/src/discord-player-profile.js";
import {execFileSync} from "node:child_process";
const actor="100000000000000077",other="100000000000000078",account="77777777-7777-4777-8777-777777777777";
function setup(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER)");
 const insert=sql.prepare("INSERT INTO player_records VALUES(?,?,?,?,?,?,?,?,?,?)");
 insert.run("Zenith",7,actor,"old name","OldDriver",account,"https://trackmania.io/#/player/"+account,"inactive",1,1);
 insert.run("Other",7,actor,"other name","OtherLeague",account,"https://trackmania.io/#/player/"+account,"active",1,1);
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}})}}}}};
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
 for(const guild of manifest.guilds){const rec=guild.commands.find(x=>x.name==="recorder");assert.deepEqual(rec.options.map(x=>x.name),["pair","validate"]);assert.deepEqual(rec.options[0].options.map(x=>x.name),["code"]);assert.equal(rec.options[0].options[0].max_length,19);const player=guild.commands.find(x=>x.name==="player");assert.deepEqual(player.options.map(x=>x.name),["show","nickname"]);assert.deepEqual(player.options[0].options.map(x=>x.name),["user","tmid"]);assert.equal(player.options[0].options[1].autocomplete,true);assert.equal(player.options[1].options,undefined);}
});

test("profile search uses active league names and returns stable public TMIDs",async()=>{
 const {sql,env}=setup();
 sql.prepare("UPDATE player_records SET membership_status='active' WHERE league_id='Zenith'").run();
 assert.deepEqual(await searchDiscordPlayers(env.OPS_CONTROL_DB,"Zenith","driver"),[{name:"TM7 · OldDriver",value:"TM7"}]);
 for(const q of ["other","old name","%","_","",account])assert.deepEqual(await searchDiscordPlayers(env.OPS_CONTROL_DB,"Zenith",q),[]);
 const interaction={application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,member:{user:{id:actor}},data:{name:"player",options:[{type:1,name:"show",options:[{type:3,name:"tmid",focused:true,value:"TM7"}]}]}};
 assert.deepEqual(await (await discordPlayerAutocomplete(interaction,env,"Zenith")).json(),{type:8,data:{choices:[{name:"TM7 · OldDriver",value:"TM7"}]}});
 for(const invalid of [{...interaction,guild_id:other},{...interaction,data:{...interaction.data,name:"queue"}}])assert.deepEqual(await (await discordPlayerAutocomplete(invalid,env,"Zenith")).json(),{type:8,data:{choices:[]}});
 sql.prepare("UPDATE player_records SET membership_status='inactive' WHERE league_id='Zenith'").run();
 assert.deepEqual(await searchDiscordPlayers(env.OPS_CONTROL_DB,"Zenith","TM7"),[]);
});
test("profile franchise and division require matching current membership and effective revision",async()=>{
 const {sql,env}=setup(),db=env.OPS_CONTROL_DB;
 sql.exec("CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT); CREATE TABLE season_roster_memberships(league_id TEXT,season_id TEXT,tmid_number INTEGER,membership_id TEXT,franchise_key TEXT,status TEXT); CREATE TABLE franchises(league_id TEXT,franchise_key TEXT,display_name TEXT,status TEXT); CREATE TABLE season_competition_policies(league_id TEXT,season_id TEXT,revision INTEGER,effective_at INTEGER,policy_json TEXT); CREATE TABLE season_division_rosters(league_id TEXT,season_id TEXT,revision INTEGER,effective_at INTEGER,policy_revision INTEGER,roster_json TEXT)");
 sql.exec("INSERT INTO seasons VALUES('Zenith','s1','active'); INSERT INTO franchises VALUES('Zenith','a','Alpine','active')");
 assert.deepEqual(await readDiscordPlayerRoster(db,"Zenith","TM7",10),{state:"unknown"});
 sql.exec("UPDATE player_records SET membership_status='active' WHERE league_id='Zenith'");
 assert.deepEqual(await readDiscordPlayerRoster(db,"Zenith","TM7",10),{state:"unrostered"});
 sql.exec("INSERT INTO season_roster_memberships VALUES('Zenith','s1',7,'m1','a','active')");
 assert.deepEqual(await readDiscordPlayerRoster(db,"Zenith","TM7",10),{state:"rostered",franchise:"Alpine",division:null});
 sql.prepare("INSERT INTO season_competition_policies VALUES('Zenith','s1',1,1,?)").run(JSON.stringify({divisions:["ML"]}));
 sql.prepare("INSERT INTO season_division_rosters VALUES('Zenith','s1',1,1,1,?)").run(JSON.stringify({groups:[{franchiseKey:"a",division:"ML",players:[{membershipId:"m1",tmidNumber:7,accountId:account}]}]}));
 const roster=await readDiscordPlayerRoster(db,"Zenith","TM7",10);
 assert.deepEqual(roster,{state:"rostered",franchise:"Alpine",division:"ML"});
 assert.match(formatDiscordPlayerRoster(roster),/Alpine.*\nDivision: \*\*ML\*\*/);
 sql.exec("UPDATE season_division_rosters SET policy_revision=2");
 assert.equal((await readDiscordPlayerRoster(db,"Zenith","TM7",10)).division,null);
 sql.exec("UPDATE season_roster_memberships SET status='ended'");
 assert.equal((await readDiscordPlayerRoster(db,"Zenith","TM7",10)).state,"unrostered");
});

test("testing panel uses active league admin in staff guild and fixed read-only sandbox destination",async()=>{
 const {handleDiscordTestingPanel:handlePanel}=await import("../backend/api/src/discord-testing-panel.js");
 const handleDiscordTestingPanel=(i,e,l,f,ctx)=>handlePanel(i,{...e,TEST_PANEL_SANDBOX:{fetch:f}},l,f,ctx);
 const {STAFF_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
 const {sql,env}=setup();
 sql.exec("CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT); INSERT INTO league_admins VALUES('Zenith',7,'active'); UPDATE player_records SET membership_status='active' WHERE league_id='Zenith'");
 Object.assign(env,{ZENITH_COMPETITION_ENVIRONMENT:"production",TEST_PANEL_ENABLED:"true"});
 const i={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:STAFF_GUILD_ID,member:{user:{id:actor}},data:{name:"testing"}};
 let calls=0;
 const fetcher=async(url,init)=>{calls++;assert.equal(url,"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health");assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");assert.deepEqual(init.headers,{Accept:"application/json"});return Response.json({status:"ok",environment:"testing",commissioned:true});};
 for(const bad of [{...i,guild_id:other},{...i,application_id:other},{...i,member:{user:{id:other}}},{...i,data:{name:"testing",options:[{name:"url",value:"https://evil.test"}]}}]){
  assert.match((await (await handleDiscordTestingPanel(bad,env,"Zenith",fetcher)).json()).data.content,/denied/);
 }
 assert.equal(calls,0);
 assert.match((await (await handleDiscordTestingPanel(i,{...env,TEST_PANEL_ENABLED:"false"},"Zenith",fetcher)).json()).data.content,/unavailable/);
 assert.equal(calls,0);
 const good=await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher)).json();
 assert.equal(good.data.flags,64);assert.deepEqual(good.data.allowed_mentions,{parse:[]});assert.match(good.data.content,/configuration: commissioned/);assert.equal(calls,1);
 const wrong=await (await handleDiscordTestingPanel(i,env,"Zenith",async()=>Response.json({status:"ok",environment:"production",commissioned:true}))).json();
 assert.match(wrong.data.content,/unavailable/);
 const oversized=await (await handleDiscordTestingPanel(i,env,"Zenith",async()=>new Response("x".repeat(1025)))).json();
 assert.match(oversized.data.content,/unavailable/);
 const revoked=await (await handleDiscordTestingPanel(i,env,"Zenith",async()=>{sql.exec("UPDATE league_admins SET status='inactive'");return Response.json({status:"ok",environment:"testing",commissioned:true});})).json();
 assert.match(revoked.data.content,/denied/);
 const manifest=JSON.parse(execFileSync(process.execPath,["scripts/register-beta-commands.mjs","--dry-run"],{encoding:"utf8"}));
 for(const g of manifest.guilds)assert.equal(g.commands.some(c=>c.name==="testing"),[STAFF_GUILD_ID,LEAGUE_GUILD_ID].includes(g.guildId));
});

test("testing panel defers scoped operations, forwards only self identity, and keeps Discord token at ingress",async()=>{
 const {handleDiscordTestingPanel:handlePanel}=await import("../backend/api/src/discord-testing-panel.js");
 const handleDiscordTestingPanel=(i,e,l,f,ctx)=>handlePanel(i,{...e,TEST_PANEL_SANDBOX:{fetch:f}},l,f,ctx);
 const {STAFF_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
 const {sql,env}=setup();
 sql.exec("CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT); INSERT INTO league_admins VALUES('Zenith',7,'active'); UPDATE player_records SET membership_status='active' WHERE league_id='Zenith'");
 Object.assign(env,{ZENITH_COMPETITION_ENVIRONMENT:"production",TEST_PANEL_ENABLED:"true",TEST_PANEL_SERVICE_SECRET:"a".repeat(64)});
 const i={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:STAFF_GUILD_ID,token:"fixture_token",member:{user:{id:actor,username:"Test player"}},data:{name:"testing",options:[{type:1,name:"validate"}]}};
 const tasks=[],calls=[],ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{calls.push([url,init]);if(url.includes("workers.dev"))return Response.json({environment:"testing",state:"validated"});return new Response(null,{status:204});};
 assert.deepEqual(await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json(),{type:5,data:{flags:64}});
 await Promise.all(tasks);
 assert.equal(calls.length,2);assert.equal(calls[0][0],"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/panel");
 const b=JSON.parse(calls[0][1].body);assert.equal(b.actor,actor);assert.equal(b.action,"validate");assert.deepEqual(Object.keys(b).sort(),["action","actor","issuedAt"]);
 assert.doesNotMatch(JSON.stringify(calls[0]),/fixture_token/);
 assert.match(calls[1][0],/fixture_token\/messages\/@original$/);
 assert.match(JSON.parse(calls[1][1].body).content,/isolated sandbox.*\n.*validated/);
 calls.length=0;tasks.length=0;
 const pair={...i,data:{name:"testing",options:[{type:1,name:"pair",options:[{type:3,name:"code",value:"0123-4567-89AB-CDEF"}]}]}};
 assert.equal((await (await handleDiscordTestingPanel(pair,env,"Zenith",fetcher,ctx)).json()).type,5);
 await Promise.all(tasks);
 assert.equal(JSON.parse(calls[0][1].body).code,"0123456789ABCDEF");
 const manifest=JSON.parse(execFileSync(process.execPath,["scripts/register-beta-commands.mjs","--dry-run"],{encoding:"utf8"}));
 for(const g of manifest.guilds){const c=g.commands.find(c=>c.name==="testing");if(c)assert.equal(c.options.find(o=>o.name==="pair").options[0].max_length,19);}

});

test("delegated league tester role grants only current self-scoped sandbox access",async()=>{
 const {handleDiscordTestingPanel:handlePanel}=await import("../backend/api/src/discord-testing-panel.js");
 const handleDiscordTestingPanel=(i,e,l,f,ctx)=>handlePanel(i,{...e,TEST_PANEL_SANDBOX:{fetch:f}},l,f,ctx);
 const {upsertLeagueSetting}=await import("../backend/api/src/league-config.js");
 const {sql,env}=setup();
 sql.exec("CREATE TABLE league_settings(league_id TEXT,setting_key TEXT,setting_json TEXT,updated_by_tmid_number INTEGER,updated_at INTEGER,PRIMARY KEY(league_id,setting_key))");
 const role="100000000000000099",tester="100000000000000090";
 const set=async value=>upsertLeagueSetting(new Request("https://fixture.invalid",{method:"PUT",body:JSON.stringify({value})}),env.OPS_CONTROL_DB,"Zenith",7,"discord.role.testing");
 assert.equal((await set(role)).status,200);
 Object.assign(env,{ZENITH_COMPETITION_ENVIRONMENT:"production",TEST_PANEL_ENABLED:"true",TEST_PANEL_SERVICE_SECRET:"a".repeat(64)});
 const i={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,token:"fixture_token",member:{user:{id:tester,username:"Test player"},roles:[role]},data:{name:"testing",options:[{type:1,name:"validate"}]}};
 let liveRoles=[role],calls=[];const tasks=[],ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{
  calls.push([url,init]);
  if(url.includes("/guilds/"))return Response.json({user:{id:tester},roles:liveRoles});
  if(url.includes("workers.dev"))return Response.json({environment:"testing",state:"not_registered"});
  return new Response(null,{status:204});
 };
 assert.deepEqual(await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json(),{type:5,data:{flags:64}});
 await Promise.all(tasks);
 const sent=calls.find(([u])=>u.includes("workers.dev"));assert.equal(JSON.parse(sent[1].body).actor,tester);assert.equal(sent[1].headers.Authorization,"Bearer "+"a".repeat(64));assert.doesNotMatch(JSON.stringify(sent),/fixture-token/);
 liveRoles=[];calls=[];assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);assert.equal(calls.length,1);
 liveRoles=[role];calls=[];await set("");assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);assert.equal(calls.length,0);
 await set(LEAGUE_GUILD_ID);assert.match((await (await handleDiscordTestingPanel({...i,member:{...i.member,roles:[LEAGUE_GUILD_ID]}},env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);
 await set(role);assert.match((await (await handleDiscordTestingPanel({...i,data:{name:"testing",options:[{type:1,name:"reset"}]}},env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);
});


test("staged /scrim consolidates queue and checkin; never registered or enabled by default",async()=>{
 const manifest=JSON.parse(execFileSync(process.execPath,["scripts/register-beta-commands.mjs","--dry-run"],{encoding:"utf8"}));
 const actions=["join","leave","status","checkin","retry"];
 assert.deepEqual(manifest.stagedDisabledCommands.map(c=>c.name),["scrim"]);
 assert.deepEqual(manifest.stagedDisabledCommands[0].options.map(o=>o.name),actions);
 for(const g of manifest.guilds){
  assert.ok(!g.commands.some(c=>["scrim","queue","checkin"].includes(c.name)));
  const testing=g.commands.find(c=>c.name==="testing");
  if(testing&&g.guildId===LEAGUE_GUILD_ID)assert.deepEqual(testing.options.filter(o=>o.name.startsWith("queue-")).map(o=>o.name).sort(),actions.map(a=>"queue-"+a).sort());
  if(testing&&g.guildId!==LEAGUE_GUILD_ID)assert.ok(testing.options.every(o=>!o.name.startsWith("queue-")));
 }
 assert.ok(!manifest.globalCommands.some(c=>["scrim","queue","checkin"].includes(c.name)));
 assert.ok(manifest.guilds.find(g=>g.guildId===LEAGUE_GUILD_ID).commands.find(c=>c.name==="match").options.some(o=>o.name==="checkin"));

 const {handleDiscordInteraction}=await import("../backend/api/src/discord-interactions.js");
 const {STAFF_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
 const keys=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const pub=Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("hex");
 const env={DISCORD_PUBLIC_KEY:pub};
 const call=async(name,options,e=env,guild_id=LEAGUE_GUILD_ID,age=0)=>{
  const body=JSON.stringify({type:2,application_id:DISCORD_APPLICATION_ID,guild_id,member:{user:{id:actor}},data:{name,options}});
  const timestamp=String(Math.floor(Date.now()/1000)-age);
  const signature=Buffer.from(await crypto.subtle.sign("Ed25519",keys.privateKey,new TextEncoder().encode(timestamp+body))).toString("hex");
  return (await handleDiscordInteraction(new Request("https://fixture.invalid/interactions",{method:"POST",body,headers:{"x-signature-ed25519":signature,"x-signature-timestamp":timestamp}}),e,"Zenith",{waitUntil:()=>assert.fail("unexpected dispatch")})).json();
 };
 for(const action of actions){
  const reply=await call("scrim",[{type:1,name:action}]);
  assert.equal(reply.data.flags,64);
  assert.match(reply.data.content,/not available yet/);
 }
 for(const name of ["queue","checkin"])assert.match((await call(name,[])).data.content,/not wired yet/);
 const enabled={...env,SCRIM_PLAYER_COMMANDS_ENABLED:"true",ZENITH_COMPETITION_ENVIRONMENT:"production",TEST_PANEL_ENABLED:"true",OPS_CONTROL_DB:{prepare:()=>assert.fail("unexpected database access")}};
 assert.match((await call("scrim",[{type:1,name:"checkin"}],enabled,LEAGUE_GUILD_ID,301)).data.content,/expired/);
 for(const options of [[],[{type:3,name:"status"}],[{type:1,name:"reset"}],[{type:1,name:"join",options:[{type:3,name:"queue",value:"production"}]}],[{type:1,name:"join"},{type:1,name:"leave"}]])assert.match((await call("scrim",options,enabled)).data.content,/not available yet/);
 for(const action of actions)assert.match((await call("scrim",[{type:1,name:action}],enabled,STAFF_GUILD_ID)).data.content,/denied/);
});


test("signed scheduling component ingress fails closed when disabled, expired, forged or outside league guild",async()=>{
 const {handleDiscordInteraction}=await import("../backend/api/src/discord-interactions.js");
 const {STAFF_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
 const keys=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const pub=Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("hex");
 const env={DISCORD_PUBLIC_KEY:pub,OPS_CONTROL_DB:{prepare:()=>assert.fail("unexpected database access")}};
 const enabled={...env,ZENITH_AVAILABILITY_ENABLED:"true",ZENITH_AVAILABILITY_DISCORD_ENABLED:"true",ZENITH_COMPETITION_ENVIRONMENT:"production"};
 const call=async(e=env,guild_id=LEAGUE_GUILD_ID,age=0,forged=false)=>{
  const body=JSON.stringify({type:3,application_id:DISCORD_APPLICATION_ID,guild_id,token:"fixture_token",member:{user:{id:actor}},data:{custom_id:"zenith-av-accept:12345678-1234-1234-1234-123456789abc",component_type:2}});
  const timestamp=String(Math.floor(Date.now()/1000)-age);
  const signature=forged?"00".repeat(64):Buffer.from(await crypto.subtle.sign("Ed25519",keys.privateKey,new TextEncoder().encode(timestamp+body))).toString("hex");
  return handleDiscordInteraction(new Request("https://fixture.invalid/interactions",{method:"POST",body,headers:{"x-signature-ed25519":signature,"x-signature-timestamp":timestamp}}),e,"Zenith",{waitUntil:()=>assert.fail("unexpected dispatch")});
 };
 assert.equal((await call(enabled,LEAGUE_GUILD_ID,0,true)).status,401);
 assert.match((await (await call(enabled,LEAGUE_GUILD_ID,301)).json()).data.content,/expired/);
 assert.match((await (await call()).json()).data.content,/unavailable/);
 assert.match((await (await call(enabled,STAFF_GUILD_ID)).json()).data.content,/unavailable/);
 assert.match((await (await call({...enabled,ZENITH_COMPETITION_ENVIRONMENT:"testing"})).json()).data.content,/unavailable/);
});

test("signed stats export ingress rejects forged, expired, disabled and out-of-scope requests before dispatch",async()=>{
 const {handleDiscordInteraction}=await import("../backend/api/src/discord-interactions.js");
 const {STAFF_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
 const keys=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const pub=Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("hex");
 const env={DISCORD_PUBLIC_KEY:pub,OPS_CONTROL_DB:{prepare:()=>assert.fail("unexpected database access")}};
 const enabled={...env,ZENITH_COMPETITION_ENVIRONMENT:"production",ZENITH_PERSONAL_STAT_EXPORT_ENABLED:"true",ZENITH_STATS_EXPORT_COMMAND_ENABLED:"true"};
 const call=async(e=env,{guild_id=LEAGUE_GUILD_ID,application_id=DISCORD_APPLICATION_ID,age=0,forged=false}={})=>{
  const body=JSON.stringify({type:2,application_id,guild_id,token:"fixture_token",member:{user:{id:actor}},data:{name:"stats",options:[{type:1,name:"export",options:[{type:3,name:"season",value:"S"},{type:3,name:"data",value:"scrim"},{type:3,name:"format",value:"csv"},{type:3,name:"policy",value:"competitive"}]}]}});
  const timestamp=String(Math.floor(Date.now()/1000)-age);
  const signature=forged?"00".repeat(64):Buffer.from(await crypto.subtle.sign("Ed25519",keys.privateKey,new TextEncoder().encode(timestamp+body))).toString("hex");
  return handleDiscordInteraction(new Request("https://fixture.invalid/interactions",{method:"POST",body,headers:{"x-signature-ed25519":signature,"x-signature-timestamp":timestamp}}),e,"Zenith",{waitUntil:()=>assert.fail("unexpected dispatch")});
 };
 assert.equal((await call(enabled,{forged:true})).status,401);
 for(const [e,overrides,pattern] of [[enabled,{age:301},/expired/],[env,{},/not enabled/],[enabled,{guild_id:STAFF_GUILD_ID},/league server/],[enabled,{application_id:"wrong"},/league server/],[{...enabled,ZENITH_COMPETITION_ENVIRONMENT:"testing"},{},/not enabled/]]){
  const r=await (await call(e,overrides)).json();assert.equal(r.type,4);assert.equal(r.data.flags,64);assert.match(r.data.content,pattern);
 }
});

test("stale player registration command redirects to Activity without writing",async()=>{
 const {handleDiscordInteraction}=await import("../backend/api/src/discord-interactions.js");
 const keys=await crypto.subtle.generateKey({name:"Ed25519"},true,["sign","verify"]);
 const hex=bytes=>Buffer.from(bytes).toString("hex");
 const publicKey=hex(await crypto.subtle.exportKey("raw",keys.publicKey));
 const body=JSON.stringify({type:2,guild_id:LEAGUE_GUILD_ID,member:{user:{id:actor}},data:{name:"player",options:[{type:1,name:"register",options:[{type:3,name:"tmio",value:"https://trackmania.io/"}]}]}});
 const timestamp=String(Math.floor(Date.now()/1000));
 const signature=hex(await crypto.subtle.sign("Ed25519",keys.privateKey,new TextEncoder().encode(timestamp+body)));
 const request=new Request("https://example.test/interactions",{method:"POST",headers:{"x-signature-ed25519":signature,"x-signature-timestamp":timestamp},body});
 const response=await handleDiscordInteraction(request,{DISCORD_PUBLIC_KEY:publicKey},"Zenith");
 const reply=await response.json();
 assert.match(reply.data.content,/Activity.*Season Registration/);
 assert.equal(reply.data.flags,64);
});
