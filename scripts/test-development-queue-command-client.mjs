import assert from 'node:assert/strict';
import {readDevelopmentQueueCommand,executeDevelopmentQueueCommand} from '../backend/api/src/testing/development-queue-command-client.js';
const token='a'.repeat(64),discordUserId='123456789012345678',requestId='12345678-1234-4234-8234-123456789012';
const scope={leagueId:'Zenith',discordUserId,requestId,action:'status'};
const env={ZENITH_COMPETITION_ENVIRONMENT:'production',TEST_PANEL_ENABLED:'true',TEST_SCRIM_COMMAND_BRIDGE_ENABLED:'true',
 TEST_SCRIM_COMMAND_BRIDGE_ORIGIN:'https://scrim-test.example.org/',TEST_SCRIM_COMMAND_BRIDGE_TOKEN:token};
const data={schema:'zenith.development-command-result.v1',requestId,action:'status',asOf:Math.floor(Date.now()/1000),
 queuesEnabled:true,truncated:false,queues:[{queueKey:'development',joinedAt:Math.floor(Date.now()/1000)-60}],sessions:[]};
let calls=0;
const good=async(url,init)=>{
 calls++;assert.equal(url.href,'https://scrim-test.example.org/internal/v1/development-command');
 assert.equal(init.method,'POST');assert.equal(init.redirect,'manual');
 assert.equal(init.headers.Authorization,'Bearer '+token);
 assert.deepEqual(JSON.parse(init.body),{schema:'zenith.development-queue-command.v1',leagueId:'Zenith',
  discordUserId,requestId,action:'status',queueKey:null});
 return Response.json(data);
};
const r=await readDevelopmentQueueCommand(env,scope,good);
assert.equal(r.schema,'zenith.development-queue-status.v1');
assert.equal(r.competitiveCreditConfirmed,false);
assert.equal(r.queues[0].queueKey,'development');
assert.equal(calls,1);
for(const [badEnv,badScope] of [
 [{...env,TEST_PANEL_ENABLED:'false'},scope],
 [{...env,ZENITH_COMPETITION_ENVIRONMENT:'testing'},scope],
 [{...env,TEST_SCRIM_COMMAND_BRIDGE_ORIGIN:'http://localhost:8788/'},scope],
 [{...env,TEST_SCRIM_COMMAND_BRIDGE_ORIGIN:'https://127.0.0.1/'},scope],
 [{...env,TEST_SCRIM_COMMAND_BRIDGE_ENABLED:'false'},scope],
 [{...env,TEST_SCRIM_COMMAND_BRIDGE_TOKEN:'unsafe'},scope],
 [env,{...scope,action:'join'}],
 [env,{...scope,discordUserId:'invalid'}]
 ])await assert.rejects(()=>readDevelopmentQueueCommand(badEnv,badScope,()=>assert.fail('unexpected HTTP call')));
assert.equal(calls,1);
for(const bad of [{...data,requestId:'another'}, {...data,asOf:1}, {...data,competitiveCreditConfirmed:true},
 {...data,queues:[{queueKey:'development',joinedAt:9999999999}]},
 {...data,sessions:[{id:'scrim-1',queueKey:'development',status:'bogus',checkedIn:false,readyCount:1,participantCount:4}]}]){
 await assert.rejects(()=>readDevelopmentQueueCommand(env,scope,async()=>Response.json(bad)));
}
console.log('Canonical Discord Worker isolated scrim status adapter validates token, origin, actor scope, freshness and response shape.');

const writeEnv={...env,TEST_SCRIM_COMMAND_MUTATIONS_ENABLED:'true',TEST_SCRIM_COMMAND_QUEUE_KEY:'development'};
for(const [action,outcome] of [['join',{joined:true,formed:false}],['leave',{left:true}],['retry',{formed:true}],['checkin',{sessionStatus:'active'}]]){
 const command={...scope,action};
 const result={schema:'zenith.development-command-result.v1',requestId,action,competitiveCreditConfirmed:false,...outcome};
 let attempts=0;
 const transport=async(url,init)=>{
  attempts++;assert.equal(init.redirect,'manual');assert.equal(url.href,'https://scrim-test.example.org/internal/v1/development-command');
  assert.deepEqual(JSON.parse(init.body),{schema:'zenith.development-queue-command.v1',leagueId:'Zenith',discordUserId,requestId,action,queueKey:action==='checkin'?null:'development'});
  return Response.json(result);
 };
 assert.deepEqual(await executeDevelopmentQueueCommand(writeEnv,command,transport),result);
 assert.equal(attempts,1);
 await assert.rejects(()=>executeDevelopmentQueueCommand(env,command,()=>assert.fail('disabled write dispatched')));
 for(const bad of [{...result,competitiveCreditConfirmed:true},{...result,requestId:'wrong'},{...result,extra:'unexpected'}])
  await assert.rejects(()=>executeDevelopmentQueueCommand(writeEnv,command,async()=>Response.json(bad)));
 let failures=0;
 await assert.rejects(()=>executeDevelopmentQueueCommand(writeEnv,command,async()=>{failures++;throw Error('timeout');}));
 assert.equal(failures,1);
}
const joinScope={...scope,action:'join'};
const joinResult={schema:'zenith.development-command-result.v1',requestId,action:'join',competitiveCreditConfirmed:false,joined:true,formed:false};
for(const progress of [null,{players:1,capacity:4},{players:3,capacity:4},{players:4,capacity:4}]){
 const result={...joinResult,queueProgress:progress};
 assert.deepEqual(await executeDevelopmentQueueCommand(writeEnv,joinScope,async()=>Response.json(result)),result);
}
for(const progress of [{players:0,capacity:4},{players:5,capacity:4},{players:3,capacity:6},{players:3,capacity:4,private:'no'},[],true]){
 await assert.rejects(()=>executeDevelopmentQueueCommand(writeEnv,joinScope,async()=>Response.json({...joinResult,queueProgress:progress})));
}
for(const progress of [null,{players:2,capacity:4}])await assert.rejects(()=>executeDevelopmentQueueCommand(writeEnv,joinScope,async()=>Response.json({...joinResult,formed:true,queueProgress:progress})));
assert.equal((await executeDevelopmentQueueCommand(writeEnv,joinScope,async()=>Response.json({...joinResult,formed:true,queueProgress:{players:4,capacity:4}}))).formed,true);
let redirectCalls=0;
const redirect=async(_url,init)=>{redirectCalls++;assert.equal(init.redirect,'manual');return Response.redirect('https://untrusted.example.org/',302);};
await assert.rejects(()=>readDevelopmentQueueCommand(env,scope,redirect));
await assert.rejects(()=>executeDevelopmentQueueCommand(writeEnv,{...scope,action:'join'},redirect));
assert.equal(redirectCalls,2,'Never follow or retry a redirect');
console.log('Development mutation adapter validates all four actions, default denial, response scope and no retry.');

import {handleDiscordTestingPanel} from '../backend/api/src/discord-testing-panel.js';
import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID,STAFF_GUILD_ID} from '../backend/api/src/discord-platform.js';
const role='123456789012345679';
const panelEnv={...writeEnv,DISCORD_BOT_TOKEN:'synthetic',OPS_CONTROL_DB:{prepare:()=>({bind:()=>({all:async()=>({results:[{setting_key:'discord.role.testing',setting_json:JSON.stringify(role)}]})})})}};
const interaction={type:2,id:'123456789012345680',token:'synthetic',application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,member:{user:{id:discordUserId},roles:[role]},data:{name:'testing',options:[{type:1,name:'queue-join'}]}};
for(const variant of [{...interaction,member:{...interaction.member,roles:[]}},{...interaction,guild_id:STAFF_GUILD_ID},{...interaction,application_id:'wrong'}]){
 const response=await handleDiscordTestingPanel(variant,panelEnv,'Zenith',()=>assert.fail('unauthorized network'),{waitUntil:()=>assert.fail('unauthorized dispatch')});
 const reply=await response.json();assert.equal(reply.data.flags,64);assert.match(reply.data.content,/denied/i);
}
let tasks=[],bridgeCalls=0,patches=0,memberCalls=0;
const panelFetch=async(url,init)=>{
 const target=String(url);
 if(target.includes('/members/')){memberCalls++;return Response.json({user:{id:discordUserId},roles:[role]});}
 if(target.includes('/internal/v1/development-command')){bridgeCalls++;const body=JSON.parse(init.body);assert.equal(body.discordUserId,discordUserId);assert.equal(body.action,'join');return Response.json({schema:'zenith.development-command-result.v1',requestId:body.requestId,action:'join',competitiveCreditConfirmed:false,joined:true,formed:false,queueProgress:{players:3,capacity:4}});}
 if(target.includes('/webhooks/')){patches++;assert.match(JSON.parse(init.body).content,/Joined queue.*3\/4/);return Response.json({});}
 assert.fail('unexpected network');
};
const deferred=await handleDiscordTestingPanel(interaction,panelEnv,'Zenith',panelFetch,{waitUntil:p=>tasks.push(p)});
assert.deepEqual(await deferred.json(),{type:5,data:{flags:64}});
await Promise.all(tasks);assert.equal(bridgeCalls,1);assert.equal(patches,1);assert.equal(memberCalls,3);
console.log('Test Team queue panel rejects unauthorized scope and defers authorized private execution.');
