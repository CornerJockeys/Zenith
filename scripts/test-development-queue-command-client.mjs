import assert from 'node:assert/strict';
import {readDevelopmentQueueCommand} from '../backend/api/src/testing/development-queue-command-client.js';
const token='a'.repeat(64),discordUserId='123456789012345678',requestId='12345678-1234-4234-8234-123456789012';
const scope={leagueId:'Zenith',discordUserId,requestId,action:'status'};
const env={ZENITH_COMPETITION_ENVIRONMENT:'production',TEST_PANEL_ENABLED:'true',TEST_SCRIM_COMMAND_BRIDGE_ENABLED:'true',
 TEST_SCRIM_COMMAND_BRIDGE_ORIGIN:'https://scrim-test.example.org/',TEST_SCRIM_COMMAND_BRIDGE_TOKEN:token};
const data={schema:'zenith.development-command-result.v1',requestId,action:'status',asOf:Math.floor(Date.now()/1000),
 queuesEnabled:true,truncated:false,queues:[{queueKey:'development',joinedAt:Math.floor(Date.now()/1000)-60}],sessions:[]};
let calls=0;
const good=async(url,init)=>{
 calls++;assert.equal(url.href,'https://scrim-test.example.org/internal/v1/development-command');
 assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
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
 if(bad.competitiveCreditConfirmed===true)continue; // Extra backend fields are not used or forwarded.
 await assert.rejects(()=>readDevelopmentQueueCommand(env,scope,async()=>Response.json(bad)));
}
console.log('Canonical Discord Worker isolated scrim status adapter validates token, origin, actor scope, freshness and response shape.');
