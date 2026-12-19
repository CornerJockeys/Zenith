import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  processDueMatchCheckins,
  recordMatchConfirmation,
  initiateNcp,
  respondToNcp,
  readMatchDayState,
} from "../backend/api/src/match-day.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const names = (await readdir(path.join(root, "backend/api/migrations"))).filter(name=>/^\d+_.*\.sql$/.test(name)).sort();
const sqlite = new DatabaseSync(":memory:");
for (const name of names) {
  sqlite.exec(await readFile(path.join(root, "backend/api/migrations", name), "utf8"));
}
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const now = Math.floor(Date.now() / 1000);
const insert = (sql, ...args) => sqlite.prepare(sql).run(...args);

function d1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => {
              const result = db.prepare(sql).run(...args);
              return { meta: { changes: Number(result.changes ?? 0) } };
            },
            first: async () => db.prepare(sql).get(...args) ?? null,
            all: async () => ({ results: db.prepare(sql).all(...args) }),
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

for (const [id, discord, name, account] of [
  [10, "100000000000000010", "HomeGM", "10101010-1010-4010-8010-101010101010"],
  [11, "100000000000000011", "AwayGM", "11111111-1111-4111-8111-111111111112"],
  [12, "100000000000000012", "Outsider", "12121212-1212-4212-8212-121212121212"],
]) {
  insert("INSERT INTO player_records (league_id, tmid_number, discord_user_id, discord_name, tm_name, tmio_url, tm_account_id, created_by_discord_user_id, membership_status, created_at, updated_at) VALUES ('Zenith',?,?,?,?,?,?,?,'active',?,?)",
    id, discord, name, name, "https://trackmania.io/#/player/" + account,
    account, discord, now, now);
}
insert("INSERT INTO seasons (league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES ('Zenith','beta','Beta','active',10,?,?)", now, now);
for (const [key, id] of [["home", 10], ["away", 11]]) {
  insert("INSERT INTO franchises (league_id,franchise_key,display_name,created_by_tmid_number,created_at,updated_at) VALUES ('Zenith',?,?,?, ?,?)",
    key, key, id, now, now);
  insert("INSERT INTO franchise_staff_assignments (assignment_id,league_id,tmid_number,franchise_key,position,starts_at,granted_by_tmid_number,created_at,updated_at) VALUES (?,'Zenith',?,?,'gm',?,?,?,?)",
    key + "-gm", id, key, now - 3600, id, now, now);
}
for (const [id, start] of [
  ["late", now - 2000], ["both-played", now - 2000],
  ["rejected", now - 2000], ["early", now - 200],
]) {
  insert("INSERT INTO matches (league_id,match_id,season_id,round_key,home_team_key,away_team_key,status,scheduled_start_at,schedule_version,created_at,updated_at) VALUES ('Zenith',?,'beta','week-1','home','away','scheduled',?,1,?,?)",
    id, start, now, now);
}
const db = d1Adapter(sqlite);
const ids = ["100000000000000010", "100000000000000011", "100000000000000012"];
const request = (body) => new Request("https://zenith.test/", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

let result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "No roster" }),
  db, "Zenith", ids[0], "early");
assert(result.status === 409, "NCP was permitted before the grace window");

result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "No roster" }),
  db, "Zenith", ids[2], "late");
assert(result.status === 403, "Outsider was allowed to initiate an NCP");

const due = await processDueMatchCheckins({}, db, "Zenith", now);
assert(due.prompted === 3, "15-minute due check failed");
const duplicateDue = await processDueMatchCheckins({}, db, "Zenith", now);
assert(duplicateDue.prompted === 0, "Deadline prompt duplicated on cron retry");

result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "Unable to field roster" }),
  db, "Zenith", ids[0], "late");
assert(result.ok, "NCP request failed");
let body = await result.json();
assert(body.state === "ncp_pending", "One team incorrectly processed NCP");
const caseId = body.ncp.caseId;
assert(body.ncp.votes.length === 1 && body.ncp.votes[0].teamKey === "home",
  "Initiating team's vote was not preserved");

result = await respondToNcp(request({ caseId, teamKey: "away", response: "accepted" }),
  db, "Zenith", ids[0], "late");
assert(result.status === 403, "Home team impersonated away agreement");

result = await respondToNcp(request({ caseId, response: "accepted" }),
  db, "Zenith", ids[1], "late");
body = await result.json();
assert(body.state === "ncp_processed", "Both-team NCP agreement did not process");
const events = sqlite.prepare("SELECT * FROM match_outcome_events WHERE match_id='late'").all();
assert(events.length === 1 && events[0].penalized_team_key === "away",
  "Durable outcome event was not emitted");

result = await respondToNcp(request({ caseId, response: "accepted" }),
  db, "Zenith", ids[1], "late");
assert(result.status === 409, "Closed case accepted further votes");

result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "Duplicate" }),
  db, "Zenith", ids[0], "late");
assert(result.status === 409, "A resolved match accepted another NCP");

result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "Claim" }),
  db, "Zenith", ids[0], "rejected");
body = await result.json();
result = await respondToNcp(request({ caseId: body.ncp.caseId, response: "rejected" }),
  db, "Zenith", ids[1], "rejected");
body = await result.json();
assert(body.ncp.status === "rejected" && body.outcome === null,
  "Rejected NCP incorrectly generated outcome");

for (const [id, response] of [[ids[0],"played"],[ids[1],"played"]]) {
  result = await recordMatchConfirmation(request({ response }),
    db, "Zenith", id, "both-played");
  assert(result.ok, "Match confirmation failed");
}
body = await (await readMatchDayState(db, "Zenith", "both-played")).json();
assert(body.state === "awaiting_submissions", "Both played confirmations not acknowledged");
result = await initiateNcp(request({ penalizedTeamKey: "away", reason: "Too late" }),
  db, "Zenith", ids[0], "both-played");
assert(result.status === 409, "Fully played match accepted NCP");

for (const [receipt, team] of [["a", "home"], ["b", "home"], ["c", "away"]]) {
  insert("INSERT INTO match_submission_receipts (receipt_id,league_id,match_id,team_key,source,sha256,raw_object_key,created_at) VALUES (?,'Zenith','both-played',?,'manual',?,?,?)",
    receipt, team, "a".repeat(64), "evidence/" + receipt, now);
}
const receipts = sqlite.prepare("SELECT receipt_id FROM match_submission_receipts").all();
assert(receipts.length === 3, "Identical submission hashes were discarded");
const teams = sqlite.prepare("SELECT COUNT(DISTINCT team_key) AS count FROM match_submission_receipts").get();
assert(teams.count === 2, "Team quorum counted individual uploads");

console.log("Match-day NCP checks passed: grace, cron, authorization, two-team votes, outcome, dedupe.");

insert("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,scheduled_start_at,schedule_version,created_at,updated_at) VALUES('Zenith','retry-checkin','beta','regular','week-1','2v2','home','away','scheduled',?,1,?,?)",now-1200,now,now);
let delivered=[];
const failed=await processDueMatchCheckins({},db,"Zenith",now,async payload=>{delivered.push(payload);return {posted:false};});
assert(failed.prompted===1&&failed.retried===1,"failed check-in not persisted");
assert((await processDueMatchCheckins({},db,"Zenith",now,async()=>{throw Error("early retry");})).retried===0,"retry before due");
await recordMatchConfirmation(request({response:"played"}),db,"Zenith",ids[0],"retry-checkin");
delivered=[];
const retried=await processDueMatchCheckins({},db,"Zenith",now+60,async payload=>{delivered.push(payload);return {posted:true};});
assert(retried.sent===1&&delivered.length===1&&delivered[0].outstandingTeamKeys.join(",")==="away","retry did not target outstanding team");
assert((await processDueMatchCheckins({},db,"Zenith",now+120,async()=>({posted:true}))).sent===0,"sent check-in repeated");
console.log("- check-in retry and outstanding confirmation recovery: verified");
  
// IE2b.1: full-schema read-only route resolution. Direct fixture writes simulate
// future activation; runtime activation and live delivery are not yet exposed.
const {readOperationalDestination,resolveOperationalDestination}=await import("../backend/api/src/discord-operational-routing.js");
const routeLeague="Zenith";
const routeApp="100000000000000090",routeA="100000000000000091",routeB="100000000000000092";
const setting=(key,value)=>insert("INSERT INTO league_settings(league_id,setting_key,setting_json,updated_by_tmid_number,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json",routeLeague,key,JSON.stringify(value),10,now);
const draft=(key,rev,mode,channel=null,app=null)=>insert("INSERT INTO discord_destination_drafts(league_id,destination_key,revision,mode,channel_id,channel_name,application_id,legacy_channel_id,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)",routeLeague,key,rev,mode,channel,channel?"test-channel":null,app,routeA,10,now);
const active=(key,revision)=>setting("discord.destination.active."+key,revision);
const read=key=>readOperationalDestination(db,routeLeague,key);
const env={DISCORD_APPLICATION_ID:routeApp};
let routeCalls=0;
const resolve=key=>resolveOperationalDestination(env,db,routeLeague,key,async(_env,id)=>{routeCalls++;assert(id===routeA||id===routeB,"unexpected channel validation");return {applicationId:routeApp};});
setting("discord.channel.scheduling",routeA);
draft("recordings",1,"assigned",routeB,routeApp);
assert((await read("recordings")).channelId===routeA,"staged draft was activated implicitly");
active("recordings",1);
assert((await resolve("recordings")).channelId===routeB,"selected route did not resolve");
draft("recordings",2,"disabled");
assert((await read("recordings")).channelId===routeB,"new draft silently replaced active revision");
active("recordings",2);
assert((await resolve("recordings")).reason==="destination_disabled"&&routeCalls===1,"disabled route attempted validation or fallback");
draft("scheduling",1,"assigned",routeB,routeApp);
active("scheduling",1);
assert((await resolve("match_day")).channelId===routeB,"inherited scheduling route not resolved");
draft("scheduling",2,"disabled");active("scheduling",2);
assert((await read("ncp")).reason==="destination_disabled","disabled scheduling inherited legacy");
active("results",99);
assert((await read("results")).state==="unavailable","missing revision fell back");
active("results",null);
assert((await read("results")).state==="unavailable","malformed pointer fell back");
draft("results",1,"assigned",routeB,"100000000000000099");active("results",1);
assert((await resolve("results")).state==="unavailable"&&routeCalls===2,"wrong application validated");
draft("results",2,"inherit");active("results",2);
draft("scheduling",3,"inherit");active("scheduling",3);
assert((await resolve("results")).channelId===routeA,"legacy inheritance did not restore");
assert((await resolveOperationalDestination({...env,ZENITH_COMPETITION_ENVIRONMENT:"sandbox"},db,routeLeague,"results",async()=>{throw Error("sandbox validation");})).state==="unavailable","sandbox route opened");
assert((await resolveOperationalDestination(env,db,routeLeague,"results",async()=>{throw Error("permission denied");})).state==="unavailable","validation failure fell back");
assert((await resolveOperationalDestination(env,db,routeLeague,"results",async()=>{setting("discord.channel.scheduling",routeB);return {applicationId:routeApp};})).state==="unavailable","route changed during validation");
assert((await read("staff")).state==="unavailable","unsupported route accepted");
assert((await readOperationalDestination(db,"another-league","results")).reason==="notification_not_configured","league scope crossed");
console.log("- operational destination resolution: staged isolation, active inheritance, disable, scope, permission and generation checks");
  
// IE2b.2a: mock Discord transport, actual fully migrated D1 fixture.
const {deliverOperationalMessage}=await import("../backend/api/src/discord-operational-delivery.js");
const deliveryEnv={...env,DISCORD_BOT_TOKEN:"fixture-only"};
const routeResolver=async(_env,_db,_league,key)=>{
 const x=await read(key);return x.state==="candidate"?{...x,state:"ready",applicationId:routeApp}:x;
};
let posts=0;
const deliver=(event,post,key="results")=>deliverOperationalMessage(deliveryEnv,db,routeLeague,key,event,"Neutral fixture",{resolve:routeResolver,post});
const okPost=async(url,init)=>{posts++;const payload=JSON.parse(init.body);assert(url.endsWith("/"+routeB+"/messages")&&payload.allowed_mentions.parse.length===0&&payload.enforce_nonce===true,"unsafe delivery");return Response.json({id:"100000000000000093",channel_id:routeB});};
assert((await deliver("sent",okPost)).state==="sent","confirmed send failed");
assert((await deliver("sent",okPost)).state==="sent"&&posts===1,"confirmed delivery repeated");
assert((await deliver("uncertain",async()=>{posts++;throw Error("lost acknowledgement");})).state==="uncertain","lost ack not uncertain");
assert((await deliver("uncertain",okPost)).state==="uncertain"&&posts===2,"ambiguous send repeated");
assert((await deliver("rate",async()=>new Response("",{status:429}))).state==="retry","429 not retryable");
assert((await deliver("rate",okPost)).state==="sent"&&posts===3,"definitive rate limit not retried");
assert((await deliver("bad_ack",async()=>Response.json({id:"100000000000000093",channel_id:routeA}))).state==="uncertain","wrong-channel acknowledgement accepted");
assert((await deliver("change",async()=>new Response("",{status:429}))).state==="retry","rate fixture failed");
setting("discord.channel.scheduling",routeA);
assert((await deliver("change",okPost)).state==="skipped"&&posts===3,"retried to changed route");
assert((await deliver("disabled",okPost,"recordings")).state==="skipped"&&posts===3,"disabled route posted");
const row=sqlite.prepare("SELECT * FROM discord_operational_deliveries WHERE state='sent' AND message_id=?").all("100000000000000093");
assert(row.length===2&&row.every(x=>x.channel_id===routeB),"delivery audit missing");
console.log("- operational transport: confirmed IDs, ambiguous sends, route changes and explicit skips");

  
// IE2b.2b: actual SQLite trigger CAS and explicit test send (mock only).
const {readActiveDestination,activateDestination,testActiveDestination}=await import("../backend/api/src/discord-destination-activation.js");
const actor={leagueId:routeLeague,actorTmidNumber:10};
const actBody=async(key,revision)=>{const a=await readActiveDestination(db,routeLeague,key);return {key,confirm:true,expectedActiveRevision:a.revision,expectedDraftRevision:revision,expectedConfigScope:a.configScope};};
const validator=async()=>({applicationId:routeApp});
const rejects=async(fn,code)=>{let caught;try{await fn();}catch(e){caught=e;}assert(caught?.message===code,"expected "+code+" got "+caught?.message);};
draft("match_day",1,"assigned",routeB,routeApp);
const firstActivation=await actBody("match_day",1);
assert((await activateDestination(db,actor,firstActivation,validator)).activatedRevision===1,"activation failed");
assert((await read("match_day")).channelId===routeB,"activation did not apply canonical pointer");
await rejects(()=>activateDestination(db,actor,firstActivation,validator),"destination_revision_conflict");
draft("match_day",2,"disabled");
const staleActivation=await actBody("match_day",2);
draft("match_day",3,"inherit");
await rejects(()=>activateDestination(db,actor,staleActivation,validator),"destination_revision_conflict");
const revoked=await actBody("match_day",3);
await rejects(()=>activateDestination(db,actor,revoked,validator,async()=>false),"league_admin_required");
await rejects(()=>activateDestination(db,actor,revoked,async()=>{setting("discord.channel.scheduling",routeB);return {applicationId:routeApp};}),"destination_revision_conflict");
assert(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_destination_activations").get().n===1,"failed activation left audit");
assert((await read("match_day")).channelId===routeB,"failed activation changed pointer");
setting("discord.channel.scheduling",routeA);
const testView=await readActiveDestination(db,routeLeague,"match_day");
const testBody={key:"match_day",confirm:true,expectedConfigScope:testView.configScope,expectedRouteScope:testView.routeScope};
let testPosts=0;
const testOptions={resolve:routeResolver,post:async(url,init)=>{testPosts++;assert(JSON.parse(init.body).content==="Zenith channel configuration test. No action is required.","unsafe test content");return okPost(url,init);},now};
assert((await testActiveDestination(deliveryEnv,db,actor,testBody,async()=>true,testOptions)).state==="sent"&&testPosts===1,"test send failed");
await rejects(()=>testActiveDestination(deliveryEnv,db,actor,testBody,async()=>true,testOptions),"destination_test_rate_limited");
assert(testPosts===1,"test rate limit failed");
await rejects(()=>testActiveDestination(deliveryEnv,db,actor,{...testBody,expectedRouteScope:"stale"},async()=>true,{...testOptions,now:now+61}),"destination_revision_conflict");
assert(testPosts===1,"stale test posted");
console.log("- active destination CAS, audit atomicity, authority, test scope and rate limit");

  
// IE2c.1: purpose-scoped legacy destination inventory and staged intent.
const {serviceDestinationDefinitions,readServiceDestinationDrafts,saveServiceDestinationDraft}=await import("../backend/api/src/discord-service-destination-drafts.js");
const svc=serviceDestinationDefinitions();
assert(svc.some(x=>x.key==="registration_log")&&svc.some(x=>x.key==="ticket_parent")&&svc.some(x=>x.key==="ticket_transcripts")&&svc.some(x=>x.key==="ticket_staff.admissions"),"legacy destination coverage missing");
assert(!svc.some(x=>x.key.includes("replay")||x.key.includes("scrim")),"invented unused destination");
const svcBody={key:"ticket_transcripts",mode:"assigned",channelId:routeB,expectedRevision:0,confirm:true};
const beforeSvc=(await readServiceDestinationDrafts(db,routeLeague)).destinations.find(x=>x.key===svcBody.key);
const savedSvc=await saveServiceDestinationDraft(db,actor,svcBody);
assert(savedSvc.revision===1&&savedSvc.channelId===routeB&&savedSvc.activeChannelId===beforeSvc.activeChannelId&&savedSvc.validationState==="ownership_and_privacy_pending","staged service draft changed active route or claimed validation");
await rejects(()=>saveServiceDestinationDraft(db,actor,svcBody),"destination_revision_conflict");
await rejects(()=>saveServiceDestinationDraft(db,actor,{...svcBody,expectedRevision:1},async()=>false),"league_admin_required");
await rejects(()=>saveServiceDestinationDraft(db,actor,{...svcBody,key:"ticket_staff.unknown"}),"invalid_destination_draft");
await rejects(()=>saveServiceDestinationDraft(db,actor,{...svcBody,channelId:123}),"invalid_destination_draft");
const otherSvc=(await readServiceDestinationDrafts(db,"other-league")).destinations.find(x=>x.key===svcBody.key);
assert(otherSvc.revision===0,"service draft crossed league scope");
assert(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_service_destination_drafts").get().n===1,"rejected service draft wrote audit");
console.log("- service destination registry and immutable staged intents");

  
// IE2c.2a: shared read contract, exact purpose and credential scope.
const {readServiceDestination,handleOpsServiceDestinationRead}=await import("../backend/api/src/discord-service-destination-routing.js");
const legacySvc=await readServiceDestination(db,routeLeague,"ticket_transcripts","ops");
assert(legacySvc.revision===0&&legacySvc.channelId===beforeSvc.activeChannelId,"service draft leaked into effective routing");
assert((await readServiceDestination(db,routeLeague,"registration_log","worker")).state==="unavailable","unsupported consumer admitted");
setting("discord.service_destination.active.ticket_transcripts",1);
assert((await readServiceDestination(db,routeLeague,"ticket_transcripts","ops")).state==="locked","unvalidated assignment allowed");
setting("discord.service_destination.active.ticket_transcripts",99);
assert((await readServiceDestination(db,routeLeague,"ticket_transcripts","ops")).state==="unavailable","invalid pointer fell back");
setting("discord.service_destination.active.ticket_transcripts",1);
const svcToken="a".repeat(64),svcEnv={ZENITH_COMPETITION_ENVIRONMENT:"production",ZENITH_OPS_CHANNEL_CONFIG_TOKEN:svcToken,OPS_CONTROL_DB:db};
const svcUrl=new URL("https://zenith.test/internal/v1/ops/discord-destinations/ticket_parent");
const svcReq=(token,method="GET",url=svcUrl)=>new Request(url,{method,headers:{Authorization:"Bearer "+token}});
const svcRead=(req,env=svcEnv,url=svcUrl)=>handleOpsServiceDestinationRead(req,url,env,routeLeague);
assert((await svcRead(svcReq("b".repeat(64)))).status===401,"wrong credential admitted");
assert((await svcRead(svcReq(svcToken),{...svcEnv,ZENITH_COMPETITION_ENVIRONMENT:"testing"})).status===404,"sandbox service read exposed");
assert((await svcRead(svcReq(svcToken),{...svcEnv,ZENITH_OPS_CHANNEL_CONFIG_TOKEN:""})).status===404,"unconfigured endpoint exposed");
assert((await svcRead(svcReq(svcToken,"POST"))).status===405,"service write admitted");
const svcResponse=await svcRead(svcReq(svcToken));
assert(svcResponse.ok&&svcResponse.headers.get("Cache-Control")==="no-store"&&(await svcResponse.json()).key==="ticket_parent","service read failed");
console.log("- scoped OPS service route reads, unvalidated assignment lock and authentication");

  
// IE2c.2b.1: purpose-specific permission and privacy proof, mock Discord only.
const {validateServiceChannel}=await import("../backend/api/src/discord-service-channel-validation.js");
const {resolveWorkerServiceDestination}=await import("../backend/api/src/discord-service-destination-routing.js");
const vg="100000000000000101",vb="100000000000000102",vr="100000000000000103",vx="100000000000000104",vc="100000000000000105",vl="100000000000000106";
const view=1n<<10n,send=1n<<11n,embed=1n<<14n,attach=1n<<15n,history=1n<<16n,manage=1n<<34n,privateThread=1n<<36n,threadSend=1n<<38n;
let rolePerm=view|send|embed|attach|history|manage|privateThread|threadSend;
const restrictedRows=[{id:vg,type:0,allow:"0",deny:String(view)},{id:vr,type:0,allow:String(view),deny:"0"}];
let targetRows=restrictedRows,baselineRows=restrictedRows,targetGuild=vg,actualApp=routeApp;
const look=async path=>{
 if(path==="/oauth2/applications/@me")return {id:actualApp};
 if(path==="/users/@me")return {id:vb,bot:true};
 if(path==="/channels/"+vc)return {id:vc,guild_id:targetGuild,type:0,name:"fixture",permission_overwrites:targetRows};
 if(path==="/channels/"+vl)return {id:vl,guild_id:vg,type:0,name:"legacy",permission_overwrites:baselineRows};
 if(path==="/guilds/"+vg+"/members/"+vb)return {user:{id:vb},roles:[vr]};
 if(path==="/guilds/"+vg+"/roles")return [{id:vg,permissions:String(view)},{id:vr,permissions:String(rolePerm)},{id:vx,permissions:String(view)}];
 throw Error("unexpected lookup "+path);
};
const vinput={key:"ticket_transcripts",guildId:vg,channelId:vc,legacyChannelId:vl,applicationId:routeApp};
assert((await validateServiceChannel(vinput,look)).privacy==="restricted_baseline","restricted proof failed");
rolePerm&=~attach;
await rejects(()=>validateServiceChannel(vinput,look),"destination_permissions_missing");
rolePerm|=attach;
targetRows=[{id:vr,type:0,allow:String(view),deny:"0"}];
await rejects(()=>validateServiceChannel(vinput,look),"destination_privacy_unconfirmed");
targetRows=[...restrictedRows,{id:vx,type:0,allow:String(view),deny:"0"}];
await rejects(()=>validateServiceChannel(vinput,look),"destination_privacy_unconfirmed");
await rejects(()=>validateServiceChannel({...vinput,key:"ticket_staff.admissions",staffRoles:[vr]},look),"destination_privacy_unconfirmed");
targetRows=restrictedRows;targetGuild=vx;
await rejects(()=>validateServiceChannel(vinput,look),"destination_channel_invalid");
targetGuild=vg;actualApp=vx;
await rejects(()=>validateServiceChannel(vinput,look),"destination_application_mismatch");
actualApp=routeApp;rolePerm&=~privateThread;
await rejects(()=>validateServiceChannel({...vinput,key:"ticket_parent"},look),"destination_permissions_missing");
rolePerm|=privateThread;
assert((await validateServiceChannel({...vinput,key:"ticket_parent"},look)).channelId===vc,"parent proof failed");
const workerEnv={ZENITH_COMPETITION_ENVIRONMENT:"production",ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED:"true",DISCORD_APPLICATION_ID:routeApp};
const parentRoute=await readServiceDestination(db,routeLeague,"ticket_parent","worker");
const workerProof=async(_env,key,id)=>({applicationId:routeApp,channelId:id,guildId:parentRoute.guildId});
assert((await resolveWorkerServiceDestination({...workerEnv,ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED:"false"},db,routeLeague,"ticket_parent",workerProof)).state==="unavailable","uncommissioned worker route exposed");
assert((await resolveWorkerServiceDestination(workerEnv,db,routeLeague,"ticket_parent",workerProof)).state==="ready","worker route failed");
assert((await resolveWorkerServiceDestination(workerEnv,db,routeLeague,"ticket_parent",async()=>{setting("discord.service_destination.active.ticket_parent",999);return workerProof(workerEnv,"ticket_parent",parentRoute.channelId);})).state==="unavailable","worker route mutation bypassed");
console.log("- service channel purpose permissions, audience proof, application and route generation");

  
// IE2c.3a: exact, short-lived OPS proof challenges, no activation.
const {requestServiceProof,readServiceProof,handleOpsChannelProof}=await import("../backend/api/src/discord-service-destination-proofs.js");
const proofToken="c".repeat(64),proofEnv={...svcEnv,ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED:"true",ZENITH_OPS_CHANNEL_PROOF_TOKEN:proofToken,ZENITH_OPS_DISCORD_APPLICATION_ID:routeApp};
const proofBody={key:"ticket_transcripts",expectedRevision:1,confirm:true};
await rejects(()=>requestServiceProof({...proofEnv,ZENITH_OPS_CHANNEL_PROOF_TOKEN:svcToken},db,actor,proofBody),"destination_validation_unavailable");
const proof=await requestServiceProof(proofEnv,db,actor,proofBody,async()=>true,now);
await rejects(()=>requestServiceProof(proofEnv,db,actor,proofBody,async()=>true,now),"destination_test_rate_limited");
const proofUrl=new URL("https://zenith.test/internal/v1/ops/discord-destination-proofs");
const proofReq=(token,body)=>new Request(proofUrl,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token},...(body?{body:JSON.stringify(body)}:{})});
const proofRead=(req,t=now)=>handleOpsChannelProof(req,proofUrl,proofEnv,routeLeague,t);
assert((await proofRead(proofReq(svcToken))).status===401,"read credential can attest");
const challenge=(await (await proofRead(proofReq(proofToken))).json()).challenge;
assert(challenge.proofId===proof.proofId&&challenge.channelId===routeB&&challenge.revision===1,"wrong proof target");
const attest={proofId:proof.proofId,applicationId:routeApp,verified:true};
assert((await proofRead(proofReq(proofToken,{...attest,applicationId:vx}))).status===400,"wrong app can attest");
assert((await proofRead(proofReq(proofToken,attest),now+120)).status===409,"expired proof accepted");
assert((await proofRead(proofReq(proofToken,attest),now+1)).ok,"proof completion failed");
assert((await proofRead(proofReq(proofToken,attest),now+2)).status===409,"proof replay accepted");
assert((await readServiceProof(db,routeLeague,"ticket_transcripts",1,now+2)).state==="verified","proof state not persisted");
assert((await readServiceProof(db,routeLeague,"ticket_transcripts",1,now+120)).state==="expired","proof never expired");
assert((await readServiceDestination(db,routeLeague,"ticket_transcripts","ops")).state==="locked","proof activated assignment");
console.log("- bounded scoped OPS proof requests, attestation and expiry; no route activation");

  
// IE2c.3b: audited activation consumes proof, not merely an active pointer.
const {activateServiceDestination,readServiceActive}=await import("../backend/api/src/discord-service-destination-activation.js");
const actEnv={...proofEnv,ZENITH_SERVICE_CHANNEL_ACTIVATION_ENABLED:"true",DISCORD_APPLICATION_ID:routeApp,DISCORD_BOT_TOKEN:"fixture"};
// Remove deliberately corrupt direct-pointer fixture; no legitimate active revision yet.
insert("DELETE FROM league_settings WHERE league_id=? AND setting_key=?",routeLeague,"discord.service_destination.active.ticket_transcripts");
const svcAct={key:"ticket_transcripts",expectedActiveRevision:0,expectedDraftRevision:1,proofId:proof.proofId,confirm:true};
const svcProofWorker=async(_env,key,id)=>({applicationId:routeApp,guildId:beforeSvc.guildId,channelId:id});
const svcActOptions={validate:svcProofWorker,clock:()=>now+2};
await rejects(()=>activateServiceDestination({...actEnv,ZENITH_SERVICE_CHANNEL_ACTIVATION_ENABLED:"false"},db,actor,svcAct,async()=>true,svcActOptions),"destination_validation_unavailable");
await rejects(()=>activateServiceDestination(actEnv,db,{...actor,actorTmidNumber:11},svcAct,async()=>true,svcActOptions),"destination_proof_required");
await rejects(()=>activateServiceDestination(actEnv,db,actor,svcAct,async()=>true,{...svcActOptions,clock:()=>now+120}),"destination_proof_required");
await rejects(()=>activateServiceDestination(actEnv,db,actor,svcAct,async()=>false,svcActOptions),"league_admin_required");
await rejects(()=>activateServiceDestination(actEnv,db,actor,svcAct,async()=>true,{...svcActOptions,validate:async()=>({applicationId:vx,guildId:beforeSvc.guildId,channelId:routeB})}),"destination_application_mismatch");
assert((await readServiceActive(db,routeLeague,"ticket_transcripts")).revision===0,"failed activation changed route");
const activatedSvc=await activateServiceDestination(actEnv,db,actor,svcAct,async()=>true,svcActOptions);
assert(activatedSvc.activatedRevision===1&&activatedSvc.active.channelId===routeB,"activation did not select verified draft");
const activeSvc=await readServiceDestination(db,routeLeague,"ticket_transcripts","worker");
assert(activeSvc.state==="candidate"&&activeSvc.channelId===routeB&&activeSvc.workerApplicationId===routeApp,"activated route not available to worker");
assert((await readServiceDestination(db,routeLeague,"ticket_transcripts","ops")).opsApplicationId===routeApp,"OPS application not pinned");
assert((await resolveWorkerServiceDestination({...actEnv,DISCORD_APPLICATION_ID:vx},db,routeLeague,"ticket_transcripts",svcProofWorker)).state==="unavailable","worker identity change bypassed");
await rejects(()=>activateServiceDestination(actEnv,db,actor,svcAct,async()=>true,svcActOptions),"destination_revision_conflict");
assert(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_service_destination_activations").get().n===1,"activation audit duplicated");
const activeReadUrl=new URL("https://zenith.test/internal/v1/ops/discord-destinations/ticket_transcripts");
assert((await handleOpsServiceDestinationRead(svcReq(svcToken,"GET",activeReadUrl),activeReadUrl,actEnv,routeLeague)).ok,"active OPS read failed");
assert((await handleOpsServiceDestinationRead(svcReq(svcToken,"GET",activeReadUrl),activeReadUrl,{...actEnv,ZENITH_OPS_DISCORD_APPLICATION_ID:vx},routeLeague)).status===503,"changed OPS app received active route");
console.log("- service activation atomic proof binding, authorization, expiry, application pinning and cutover lock");

  
// IE2c.3c.1: durable one-way action claims, exact active scope, no retry.
const {requestServiceAction,handleOpsServiceAction,readServiceActions}=await import("../backend/api/src/discord-service-destination-actions.js");
const actionToken="d".repeat(64),actionEnv={...actEnv,ZENITH_OPS_CHANNEL_ACTION_TOKEN:actionToken};
const actionBody={key:"ticket_transcripts",kind:"test",expectedRevision:1,expectedScope:activeSvc.scope,confirm:true};
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...actionBody,expectedScope:"stale"},async()=>true,now+3),"destination_revision_conflict");
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...actionBody,kind:"panel"},async()=>true,now+3),"invalid_destination_activation");
const svcAction=await requestServiceAction(actionEnv,db,actor,actionBody,async()=>true,now+3);
await rejects(()=>requestServiceAction(actionEnv,db,actor,actionBody,async()=>true,now+4),"destination_action_blocked");
const actionUrl=new URL("https://zenith.test/internal/v1/ops/discord-destination-actions");
const actionCall=(token,b,t=now+4,allowed=true)=>handleOpsServiceAction(new Request(actionUrl,{method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify({...b,applicationId:routeApp})}),actionUrl,actionEnv,routeLeague,{clock:()=>t,authorized:async()=>allowed});
assert((await actionCall(proofToken,{operation:"claim"})).status===401,"proof token can claim sends");
const claimAction=(await (await actionCall(actionToken,{operation:"claim"})).json()).action;
assert(claimAction.actionId===svcAction.actionId&&claimAction.channelId===routeB,"action scope mismatch");
assert((await (await actionCall(actionToken,{operation:"claim"})).json()).action===null,"claimed action replayed");
assert((await actionCall(actionToken,{operation:"authorize",actionId:svcAction.actionId},now+5,false)).status===409,"revoked actor allowed");
assert((await actionCall(actionToken,{operation:"authorize",actionId:svcAction.actionId})).ok,"claimed route authorization failed");
assert((await readServiceActions(db,routeLeague,"ticket_transcripts",now+124))[0].state==="uncertain","lost action not visible");
await rejects(()=>requestServiceAction(actionEnv,db,actor,actionBody,async()=>true,now+130),"destination_action_blocked");
assert((await actionCall(actionToken,{operation:"finish",actionId:svcAction.actionId,state:"sent",messageId:routeA})).ok,"action receipt rejected");
assert((await readServiceActions(db,routeLeague,"ticket_transcripts",now+130))[0].messageId===routeA,"action receipt absent");
assert((await actionCall(actionToken,{operation:"finish",actionId:svcAction.actionId,state:"sent",messageId:routeA})).status===409,"terminal action changed");
console.log("- service channel action queue, one-way claim, uncertain readback and confirmed receipt");

  
// IE2c.3c.2a: Worker independent tests and read-only cross-transport review.
const {testWorkerServiceDestination}=await import("../backend/api/src/discord-worker-service-tests.js");
const {readDiscordDeliveryReview}=await import("../backend/api/src/discord-delivery-review.js");
const workerTestBody={key:"ticket_transcripts",expectedRevision:1,expectedScope:activeSvc.scope,confirm:true};
let workerTestPosts=0;
const workerTestOptions={resolve:async()=>({...activeSvc,state:"ready"}),clock:()=>now+200,post:async(url,init)=>{workerTestPosts++;assert(url.endsWith("/"+routeB+"/messages"),"worker test wrong channel");const body=JSON.parse(init.body);assert(body.content==="Zenith channel configuration test. No action is required."&&body.allowed_mentions.parse.length===0,"worker test payload leaked content");throw Error("lost acknowledgement");}};
await rejects(()=>testWorkerServiceDestination(actEnv,db,actor,{...workerTestBody,expectedScope:"wrong"},async()=>true,workerTestOptions),"destination_revision_conflict");
await rejects(()=>testWorkerServiceDestination(actEnv,db,actor,{...workerTestBody,key:"registration_log"},async()=>true,workerTestOptions),"destination_revision_conflict");
await rejects(()=>testWorkerServiceDestination(actEnv,db,actor,workerTestBody,async()=>false,workerTestOptions),"league_admin_required");
const lostWorkerTest=await testWorkerServiceDestination(actEnv,db,actor,workerTestBody,async()=>true,workerTestOptions);
assert(lostWorkerTest.state==="uncertain"&&workerTestPosts===1,"lost test not retained");
await rejects(()=>testWorkerServiceDestination(actEnv,db,actor,workerTestBody,async()=>true,{...workerTestOptions,clock:()=>now+400}),"destination_action_blocked");
assert(workerTestPosts===1,"uncertain worker test repeated");
const workerReview=await readDiscordDeliveryReview(db,routeLeague,now+400),reviewItem=workerReview.groups.find(x=>x.source==="worker_test").items.find(x=>x.id===lostWorkerTest.testId);
assert(reviewItem?.reviewState==="uncertain"&&reviewItem.channelId===routeB&&reviewItem.messageId===null,"uncertain worker test missing from review");
assert(!JSON.stringify(workerReview).includes("route_scope")&&!JSON.stringify(workerReview).includes("attempt_token"),"review leaked transport internals");
assert((await readDiscordDeliveryReview(db,"unrelated-league",now+400)).groups.every(x=>x.items.length===0),"review crossed league scope");
console.log("- worker service tests independent proof and durable uncertain outcome; scoped delivery review");

  
// IE2c.3c.2b.1: immutable human review, original receipts preserved.
const {reconcileDiscordDelivery}=await import("../backend/api/src/discord-delivery-review.js");
const recBody={source:"worker_test",key:reviewItem.key,attemptId:reviewItem.id,state:reviewItem.state,startedAt:reviewItem.startedAt,completedAt:reviewItem.completedAt,attempts:reviewItem.attempts,channelId:reviewItem.channelId,disposition:"not_found",observedMessageId:null,confirm:true};
await rejects(()=>reconcileDiscordDelivery(db,actor,{...recBody,channelId:routeA},async()=>true,now+401),"destination_revision_conflict");
await rejects(()=>reconcileDiscordDelivery(db,actor,recBody,async()=>false,now+401),"league_admin_required");
await rejects(()=>reconcileDiscordDelivery(db,{...actor,leagueId:"unrelated-league"},recBody,async()=>true,now+401),"destination_revision_conflict");
const reviewed=await reconcileDiscordDelivery(db,actor,recBody,async()=>true,now+401);
assert(reviewed.deliveryChanged===false&&reviewed.transportState==="uncertain","operator finding changed receipt");
await rejects(()=>reconcileDiscordDelivery(db,actor,recBody,async()=>true,now+402),"destination_revision_conflict");
const reviewedItem=(await readDiscordDeliveryReview(db,routeLeague,now+402)).groups.find(x=>x.source==="worker_test").items.find(x=>x.id===lostWorkerTest.testId);
assert(reviewedItem.state==="uncertain"&&reviewedItem.reconciliation.disposition==="not_found"&&!reviewedItem.canReconcile,"review state not separate");
assert(workerTestPosts===1,"review automatically retried");
const deliberate=await testWorkerServiceDestination(actEnv,db,actor,workerTestBody,async()=>true,{...workerTestOptions,clock:()=>now+403,post:async()=>{workerTestPosts++;return Response.json({id:routeA,channel_id:routeB});}});
assert(deliberate.state==="sent"&&workerTestPosts===2&&deliberate.testId!==lostWorkerTest.testId,"explicit new test not allowed after review");
assert(sqlite.prepare("SELECT state FROM discord_worker_service_tests WHERE test_id=?").get(lostWorkerTest.testId).state==="uncertain","historical transport overwritten");
console.log("- immutable scoped operator findings; explicit test recovery without replay");

  
// IE2c.3c.2b.2: lifecycle actions cannot target unrelated service purposes.
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...actionBody,kind:"adopt",targetChannelId:routeB,targetMessageId:routeA},async()=>true,now+500),"invalid_destination_activation");
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...actionBody,key:"ticket_parent",kind:"retire",targetChannelId:"not-a-channel",targetMessageId:routeA},async()=>true,now+500),"invalid_destination_activation");
console.log("- panel lifecycle requests restricted to exact ticket purpose and message IDs");


// Exercise the complete panel action lifecycle against the migrated schema,
// not only invalid requests. All provider outcomes here are synthetic.
insert("DELETE FROM league_settings WHERE league_id=? AND setting_key=?",routeLeague,"discord.service_destination.active.ticket_parent");
await saveServiceDestinationDraft(db,actor,{key:"ticket_parent",mode:"assigned",channelId:routeA,expectedRevision:0,confirm:true});
const panelProof=await requestServiceProof(proofEnv,db,actor,{key:"ticket_parent",expectedRevision:1,confirm:true},async()=>true,now+500);
assert((await proofRead(proofReq(proofToken,{proofId:panelProof.proofId,applicationId:routeApp,verified:true}),now+501)).ok,"parent proof failed");
await activateServiceDestination(actEnv,db,actor,{key:"ticket_parent",expectedActiveRevision:0,expectedDraftRevision:1,proofId:panelProof.proofId,confirm:true},async()=>true,{validate:workerProof,clock:()=>now+502});
const panelRoute=await readServiceDestination(db,routeLeague,"ticket_parent","ops");
const panelBase={key:"ticket_parent",expectedRevision:1,expectedScope:panelRoute.scope,confirm:true};
const panelLife={...panelBase,targetChannelId:routeA,targetMessageId:vc};
const adopted=await requestServiceAction(actionEnv,db,actor,{...panelLife,kind:"adopt"},async()=>true,now+510);
const claimedAdopt=(await (await actionCall(actionToken,{operation:"claim"},now+511)).json()).action;
assert(claimedAdopt.actionId===adopted.actionId&&claimedAdopt.kind==="adopt"&&claimedAdopt.targetMessageId===vc,"adoption claim scope wrong");
assert((await actionCall(actionToken,{operation:"finish",actionId:adopted.actionId,state:"sent",messageId:vl},now+512)).status===409,"wrong adoption message accepted");
assert((await actionCall(actionToken,{operation:"finish",actionId:adopted.actionId,state:"sent",messageId:vc},now+512)).ok,"adoption receipt rejected");
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...panelBase,kind:"panel"},async()=>true,now+580),"destination_action_blocked");
await rejects(()=>requestServiceAction(actionEnv,db,actor,{...panelLife,targetMessageId:vl,kind:"adopt"},async()=>true,now+580),"destination_action_blocked");
const panelTest=await requestServiceAction(actionEnv,db,actor,{...panelBase,kind:"test"},async()=>true,now+580);
assert((await (await actionCall(actionToken,{operation:"claim"},now+581)).json()).action.actionId===panelTest.actionId,"test blocked by adopted panel");
assert((await actionCall(actionToken,{operation:"finish",actionId:panelTest.actionId,state:"sent",messageId:vl},now+582)).ok,"test receipt rejected");
const retired=await requestServiceAction(actionEnv,db,actor,{...panelLife,kind:"retire"},async()=>true,now+650);
assert((await (await actionCall(actionToken,{operation:"claim"},now+651)).json()).action.kind==="retire","retire claim missing");
assert((await actionCall(actionToken,{operation:"finish",actionId:retired.actionId,state:"sent",messageId:vc},now+652)).ok,"retire receipt rejected");
const republish=await requestServiceAction(actionEnv,db,actor,{...panelBase,kind:"panel"},async()=>true,now+720);
assert(republish.state==="queued","retired panel prevented new publication");
console.log("- exact adopted/retired panel history, duplicate guard and independent tests");

insert("INSERT INTO franchise_staff_assignments(assignment_id,league_id,tmid_number,franchise_key,position,starts_at,granted_by_tmid_number,created_at,updated_at,captain_season_id,captain_division) VALUES('home-ml-captain','Zenith',12,'home','captain',?,10,?,?,'beta','ML')",now-60,now,now);
for (const [id,division] of [["captain-ml","ML"],["captain-al","AL"]]) {
 insert("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,scheduled_start_at,schedule_version,created_at,updated_at) VALUES('Zenith',?,'beta','regular','week-1',?,'home','away','scheduled',?,1,?,?)",id,division,now-2000,now,now);
}
assert((await recordMatchConfirmation(request({response:"played"}),db,"Zenith",ids[2],"captain-al")).status===403,"Captain confirmed a different tier");
assert((await initiateNcp(request({penalizedTeamKey:"away",reason:"Wrong tier"}),db,"Zenith",ids[2],"captain-al")).status===403,"Captain opened NCP in a different tier");
assert((await recordMatchConfirmation(request({response:"played"}),db,"Zenith",ids[2],"captain-ml")).ok,"Correct tier captain could not confirm");
console.log("- match-day scoped captain: same tier allowed and other tier denied");
