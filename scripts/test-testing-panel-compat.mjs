import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {handleDiscordTestingPanel as handlePanel} from "../backend/api/src/discord-testing-panel.js";
const handleDiscordTestingPanel=(i,e,l,f,ctx)=>handlePanel(i,{...e,TEST_PANEL_SANDBOX:{fetch:f}},l,f,ctx);
import {handleDiscordInteraction} from "../backend/api/src/discord-interactions.js";
import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";
import {upsertLeagueSetting} from "../backend/api/src/league-config.js";
const actor="100000000000000077",tester="100000000000000090",role="100000000000000099";
function setup(){
 const sql=new DatabaseSync(":memory:");
 for(const f of ["0001_ops_control.sql","0002_player_registry.sql","0003_ticketing.sql","0004_beta_operations.sql"])sql.exec(readFileSync(new URL("../backend/api/migrations/"+f,import.meta.url),"utf8"));
 sql.prepare("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("Zenith",7,actor,"Tester","Driver","https://trackmania.io/fixture","77777777-7777-4777-8777-777777777777",actor,1,1);
 sql.exec("INSERT INTO league_admins(league_id,tmid_number,granted_by_tmid_number,granted_at,updated_at) VALUES('Zenith',7,7,1,1)");
 const db={prepare(q){return {bind(...a){return {first:async()=>sql.prepare(q).get(...a)??null,all:async()=>({results:sql.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}})}}}}};
 return {sql,env:{OPS_CONTROL_DB:db,DISCORD_BOT_TOKEN:"fixture-bot",ZENITH_COMPETITION_ENVIRONMENT:"production",TEST_PANEL_ENABLED:"true",TEST_PANEL_SERVICE_SECRET:"a".repeat(64)}};
}
function interaction(action="health",args=[]){return {type:2,application_id:DISCORD_APPLICATION_ID,guild_id:STAFF_GUILD_ID,token:"fixture_interaction",member:{user:{id:actor,username:"Fixture"}},data:{name:"testing",options:[{type:1,name:action,options:args}]}};}
const health=()=>Response.json({status:"ok",environment:"testing",commissioned:true});
test("main-era schema: admin health, deny wrong actor/app/guild, disabled and mixed bindings, reject redirects",async()=>{
 const {sql,env}=setup(),i=interaction();let calls=0;
 const fetcher=async(url,init)=>{calls++;assert.equal(url,"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health");assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");return health();};
 for(const bad of [{...i,application_id:tester},{...i,guild_id:tester},{...i,member:{user:{id:tester}}},interaction("reset")])assert.match((await (await handleDiscordTestingPanel(bad,env,"Zenith",fetcher)).json()).data.content,/denied/);
 for(const e of [{...env,TEST_PANEL_ENABLED:"false"},{...env,TEST_CONTROL_DB:{}},{...env,TEST_RECORDINGS_BUCKET:{}}])assert.match((await (await handleDiscordTestingPanel(i,e,"Zenith",fetcher)).json()).data.content,/unavailable/);
 assert.equal(calls,0);
 const good=await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher)).json();assert.equal(good.data.flags,64);assert.match(good.data.content,/commissioned/);
 assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",async()=>new Response(null,{status:302,headers:{Location:"https://invalid.test"}}))).json()).data.content,/unavailable/);
 assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",async()=>Response.json({status:"ok",environment:"production",commissioned:true}))).json()).data.content,/unavailable/);
 sql.exec("UPDATE league_admins SET status='revoked'");assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher)).json()).data.content,/denied/);
});
test("scoped actions use sandbox only, private response, canonical pairing input",async()=>{
 const {env}=setup();let calls=[],tasks=[];const ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{calls.push([url,init]);if(url.includes("workers.dev")){const b=JSON.parse(init.body);return Response.json({environment:"testing",...(b.action==="pair"?{status:"approved"}:b.action==="register"?{status:"registered",tmid:"TM7",tmName:"Fixture"}:{state:"validated"})});}return new Response(null,{status:204});};
 for(const i of [interaction("validate"),interaction("pair",[{type:3,name:"code",value:"0123-4567-89AB-CDEF"}]),interaction("register",[{type:3,name:"tmio",value:"https://trackmania.io/fixture"}])]){
 calls=[];tasks=[];assert.equal((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).type,5);await Promise.all(tasks);assert.equal(calls.length,2);assert.equal(calls[0][0],"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/panel");const b=JSON.parse(calls[0][1].body);assert.equal(b.actor,actor);assert.equal(b.action,i.data.options[0].name);assert.doesNotMatch(JSON.stringify(calls[0]),/fixture_interaction|fixture-bot/);if(b.action==="pair")assert.equal(b.code,"0123456789ABCDEF");assert.match(calls[1][0],/fixture_interaction\/messages\/@original$/);assert.match(JSON.parse(calls[1][1].body).content,/isolated sandbox/);
 }
});
test("delegated role on existing settings schema, removal fails closed",async()=>{
 const {env}=setup();const set=value=>upsertLeagueSetting(new Request("https://fixture.invalid",{method:"PUT",body:JSON.stringify({value})}),env.OPS_CONTROL_DB,"Zenith",7,"discord.role.testing");
 assert.equal((await set(role)).status,200);const i={...interaction("validate"),guild_id:LEAGUE_GUILD_ID,member:{user:{id:tester},roles:[role]}};
 let liveRoles=[role],calls=[],tasks=[];const ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{calls.push([url,init]);if(url.includes("/guilds/"))return Response.json({user:{id:tester},roles:liveRoles});if(url.includes("workers.dev"))return Response.json({environment:"testing",state:"not_registered"});return new Response(null,{status:204});};
 assert.equal((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).type,5);await Promise.all(tasks);assert.equal(JSON.parse(calls.find(([u])=>u.includes("workers.dev"))[1].body).actor,tester);
 liveRoles=[];calls=[];assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);assert.equal(calls.length,1);
 await set("");calls=[];assert.match((await (await handleDiscordTestingPanel(i,env,"Zenith",fetcher,ctx)).json()).data.content,/denied/);assert.equal(calls.length,0);
});
test("real signed ingress rejects missing signature and expired testing command; preserves ping",async()=>{
 const {env}=setup();const k=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);env.DISCORD_PUBLIC_KEY=Buffer.from(await crypto.subtle.exportKey("raw",k.publicKey)).toString("hex");
 const request=async(i,t)=>{const body=JSON.stringify(i),sig=Buffer.from(await crypto.subtle.sign("Ed25519",k.privateKey,new TextEncoder().encode(t+body))).toString("hex");return new Request("https://fixture.invalid/interactions",{method:"POST",body,headers:{"x-signature-ed25519":sig,"x-signature-timestamp":t}});};
 const now=String(Math.floor(Date.now()/1000));assert.equal((await handleDiscordInteraction(new Request("https://fixture.invalid/interactions",{method:"POST",body:"{}"}),env,"Zenith")).status,401);
 assert.match((await (await handleDiscordInteraction(await request(interaction(),String(Number(now)-301)),env,"Zenith")).json()).data.content,/expired/);
 assert.equal((await (await handleDiscordInteraction(await request({type:1},now),env,"Zenith")).json()).type,1);
 assert.match((await (await handleDiscordInteraction(await request(interaction(),now),{...env,TEST_PANEL_ENABLED:"false"},"Zenith")).json()).data.content,/unavailable/);
});

test("failure diagnostics distinguish stages without logging sensitive data",async()=>{
 const {env}=setup(), logs=[];
 const original=console.warn;console.warn=(...args)=>logs.push(args.join(" "));
 try{
  const staff=interaction();
  assert.match((await (await handleDiscordTestingPanel(staff,env,"Zenith",async()=>new Response("fixture-secret-body",{status:403}))).json()).data.content,/unavailable/);
  assert.ok(logs.some(x=>x.includes('"stage":"health_http_rejected"')&&x.includes('"status":403')));
  assert.match((await (await handleDiscordTestingPanel(staff,env,"Zenith",async()=>{throw Error("fixture-secret-body")})).json()).data.content,/unavailable/);
  assert.ok(logs.some(x=>x.includes('"stage":"health_exception"')));
  const league={...staff,guild_id:LEAGUE_GUILD_ID,member:{user:{id:tester},roles:[role]}};
  await upsertLeagueSetting(new Request("https://fixture.invalid",{method:"PUT",body:JSON.stringify({value:role})}),env.OPS_CONTROL_DB,"Zenith",7,"discord.role.testing");
  assert.match((await (await handleDiscordTestingPanel(league,env,"Zenith",async()=>new Response("fixture-secret-body",{status:401}))).json()).data.content,/denied/);
  assert.ok(logs.some(x=>x.includes('"stage":"member_http_rejected"')&&x.includes('"status":401')));
  assert.match((await (await handleDiscordTestingPanel({...league,member:{...league.member,roles:[]}},env,"Zenith",async()=>{throw Error("must not fetch")})).json()).data.content,/denied/);
  assert.ok(logs.some(x=>x.includes('"stage":"signed_member_role_missing"')));
  assert.doesNotMatch(logs.join("\\n"),/fixture-secret-body|fixture-bot|fixture_interaction|1000000000000000/);
 }finally{console.warn=original;}
});

test("sandbox transport is binding-only, missing binding fails closed",async()=>{
 const {env}=setup(), i=interaction();
 let publicCalls=0,boundCalls=0;
 const publicFetch=async()=>{publicCalls++;throw Error("unexpected public fetch");};
 const missing=await (await handlePanel(i,env,"Zenith",publicFetch)).json();
 assert.match(missing.data.content,/unavailable/);
 assert.equal(publicCalls,0);
 const bound={...env,TEST_PANEL_SANDBOX:{fetch:async(url,init)=>{
  boundCalls++;assert.equal(url,"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health");
  assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");return health();
 }}};
 assert.match((await (await handlePanel(i,bound,"Zenith",publicFetch)).json()).data.content,/commissioned/);
 assert.equal(boundCalls,1);assert.equal(publicCalls,0);
 const tasks=[];let sandboxCalls=0,discordCalls=0;
 const scoped={...env,TEST_PANEL_SANDBOX:{fetch:async(url,init)=>{
  sandboxCalls++;assert.equal(url,"https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/panel");
  assert.equal(init.headers.Authorization,"Bearer "+"a".repeat(64));
  assert.doesNotMatch(JSON.stringify(init),/fixture-bot|fixture_interaction/);
  return Response.json({environment:"testing",state:"validated"});
 }}};
 const deferred=await (await handlePanel(interaction("validate"),scoped,"Zenith",async(url,init)=>{
  discordCalls++;assert.match(url,/^https:\/\/discord\.com\/api\/v10\/webhooks\//);
  assert.doesNotMatch(JSON.stringify(init),/a{64}/);return new Response(null,{status:204});
 },{waitUntil:p=>tasks.push(p)})).json();
 assert.equal(deferred.type,5);await Promise.all(tasks);assert.equal(sandboxCalls,1);assert.equal(discordCalls,1);
});


test("closed beta queue is league Test Team only, deferred, scoped, and read-only by default",async()=>{
 const {env}=setup();
 const set=value=>upsertLeagueSetting(new Request("https://fixture.invalid",{method:"PUT",body:JSON.stringify({value})}),env.OPS_CONTROL_DB,"Zenith",7,"discord.role.testing");
 assert.equal((await set(role)).status,200);
 const base={...env,TEST_SCRIM_COMMAND_BRIDGE_ENABLED:"true",TEST_SCRIM_COMMAND_MUTATIONS_ENABLED:"false",TEST_SCRIM_COMMAND_BRIDGE_ORIGIN:"https://beta.example.test",TEST_SCRIM_COMMAND_BRIDGE_TOKEN:"b".repeat(64),TEST_SCRIM_COMMAND_QUEUE_KEY:"development"};
 const make=action=>({...interaction("queue-"+action),id:"100000000000000123",guild_id:LEAGUE_GUILD_ID,member:{user:{id:tester},roles:[role]}});
 let tasks=[],calls=[],liveRoles=[role],replyBody;
 const ctx={waitUntil:p=>tasks.push(p)};
 const fetcher=async(url,init)=>{
  const u=String(url);calls.push([u,init]);
  if(u.includes("/guilds/"))return Response.json({user:{id:tester},roles:liveRoles});
  if(u==="https://beta.example.test/internal/v1/development-command"){
   assert.equal(init.redirect,"manual");
   assert.equal(init.headers.Authorization,"Bearer "+"b".repeat(64));
   const body=JSON.parse(init.body);
   assert.equal(body.discordUserId,tester);assert.equal(body.leagueId,"Zenith");
   assert.doesNotMatch(JSON.stringify(init),/fixture_interaction|fixture-bot|a{64}/);
   if(body.action==="status"){assert.equal(body.queueKey,null);return Response.json({schema:"zenith.development-command-result.v1",requestId:body.requestId,action:"status",asOf:Math.floor(Date.now()/1000),queuesEnabled:false,truncated:false,queues:[],sessions:[]});}
   assert.equal(body.action,"join");assert.equal(body.queueKey,"development");
   return Response.json({schema:"zenith.development-command-result.v1",requestId:body.requestId,action:"join",competitiveCreditConfirmed:false,joined:true,formed:false});
  }
  assert.match(u,/^https:\/\/discord\.com\/api\/v10\/webhooks\//);
  replyBody=JSON.parse(init.body);
  assert.deepEqual(replyBody.allowed_mentions,{parse:[]});
  return new Response(null,{status:204});
 };
 const invoke=async(i,e=base)=>{
  tasks=[];calls=[];replyBody=undefined;
  const response=await (await handlePanel(i,e,"Zenith",fetcher,ctx)).json();
  await Promise.all(tasks);return response;
 };
 const bridge=()=>calls.filter(([u])=>u==="https://beta.example.test/internal/v1/development-command");
 assert.match((await invoke({...make("status"),guild_id:STAFF_GUILD_ID,member:{user:{id:actor},roles:[role]}})).data.content,/denied/);assert.equal(bridge().length,0);
 assert.match((await invoke({...make("status"),member:{user:{id:tester},roles:[]}})).data.content,/denied/);assert.equal(bridge().length,0);
 liveRoles=[];assert.match((await invoke(make("status"))).data.content,/denied/);assert.equal(bridge().length,0);
 liveRoles=[role];assert.match((await invoke(make("status"),{...base,TEST_SCRIM_COMMAND_BRIDGE_ENABLED:"false"})).data.content,/unavailable/);assert.equal(bridge().length,0);
 const status=await invoke(make("status"));assert.equal(status.type,5);assert.equal(status.data.flags,64);assert.equal(bridge().length,1);assert.match(replyBody.content,/Queue enabled: no/);assert.match(replyBody.content,/No competitive credit/);
 const first=JSON.parse(bridge()[0][1].body).requestId;
 await invoke(make("status"));assert.equal(JSON.parse(bridge()[0][1].body).requestId,first);
 assert.equal((await invoke(make("join"))).type,5);assert.equal(bridge().length,0);assert.match(replyBody.content,/could not be confirmed/);
 assert.equal((await invoke(make("join"),{...base,TEST_SCRIM_COMMAND_MUTATIONS_ENABLED:"true"})).type,5);assert.equal(bridge().length,1);assert.match(replyBody.content,/Joined queue/);assert.match(replyBody.content,/No competitive credit/);
 await set("");assert.match((await invoke(make("status"))).data.content,/denied/);assert.equal(bridge().length,0);
});
