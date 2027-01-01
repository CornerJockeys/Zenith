import test from 'node:test';
import assert from 'node:assert/strict';
import {readDevelopmentQueueCommand,executeDevelopmentQueueCommand} from '../backend/api/src/scrim-pilot-command-client.js';
import {handleDiscordScrimPilot} from '../backend/api/src/discord-scrim-pilot.js';
import {LEAGUE_GUILD_ID,DISCORD_APPLICATION_ID} from '../backend/api/src/discord-platform.js';
const env={ZENITH_COMPETITION_ENVIRONMENT:'production',SCRIM_PRODUCTION_PILOT_ENABLED:'true',
 SCRIM_PILOT_BRIDGE_ENABLED:'true',SCRIM_PILOT_MUTATIONS_ENABLED:'true',
 SCRIM_PILOT_COMMAND_TOKEN:'a'.repeat(64),SCRIM_PILOT_BRIDGE_ORIGIN:'https://pilot.example.com',SCRIM_PILOT_QUEUE_KEY:'pilot'};
const scope={leagueId:'Zenith',discordUserId:'123456789012345678',requestId:'00000000-0000-4000-8000-000000000001',action:'join'};
test('pilot transport refuses test bindings, missing switches and other queues',async()=>{
 let calls=0;const fetcher=()=>{calls++;throw Error();};
 for(const patch of [{ZENITH_COMPETITION_ENVIRONMENT:'testing'},{TEST_CONTROL_DB:{}},{SCRIM_PILOT_QUEUE_KEY:'development'},
  {SCRIM_PILOT_MUTATIONS_ENABLED:'false'},{SCRIM_PILOT_BRIDGE_ORIGIN:'http://localhost'}])
  await assert.rejects(executeDevelopmentQueueCommand({...env,...patch},scope,fetcher));
 assert.equal(calls,0);
});
test('pilot command binds actor and request and rejects credit assertions',async()=>{
 const fetcher=async(url,init)=>{
  assert.equal(new URL(url).pathname,'/internal/v1/development-command');
  const b=JSON.parse(init.body);assert.equal(b.queueKey,'pilot');assert.equal(b.discordUserId,scope.discordUserId);
  return Response.json({schema:'zenith.development-command-result.v1',requestId:scope.requestId,action:'join',
   competitiveCreditConfirmed:false,joined:true,formed:false,queueProgress:{players:2,capacity:4}});
 };
 assert.equal((await executeDevelopmentQueueCommand(env,scope,fetcher)).queueProgress.players,2);
 await assert.rejects(executeDevelopmentQueueCommand(env,scope,async()=>Response.json({
  schema:'zenith.development-command-result.v1',requestId:scope.requestId,action:'join',
  competitiveCreditConfirmed:true,joined:true,formed:false})));
});
test('signed interaction handler rejects foreign guild and test environment before database access',async()=>{
 const i={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:'other',member:{user:{id:scope.discordUserId}},data:{name:'scrim',options:[{type:1,name:'join'}]}};
 const db={prepare(){throw Error('unexpected database access');}};
 let r=await handleDiscordScrimPilot(i,{...env,OPS_CONTROL_DB:db},'Zenith');
 assert.match((await r.json()).data.content,/unavailable/);
 r=await handleDiscordScrimPilot({...i,guild_id:LEAGUE_GUILD_ID},{...env,OPS_CONTROL_DB:db,TEST_CONTROL_DB:{}},'Zenith');
 assert.match((await r.json()).data.content,/unavailable/);
});
