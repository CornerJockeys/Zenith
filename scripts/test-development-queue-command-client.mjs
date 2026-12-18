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
 await assert.rejects(()=>readDevelopmentQueueCommand(env,scope,async()=>Response.json(bad)));
}
console.log('Canonical Discord Worker isolated scrim status adapter validates token, origin, actor scope, freshness and response shape.');

const writeEnv={...env,TEST_SCRIM_COMMAND_MUTATIONS_ENABLED:'true',TEST_SCRIM_COMMAND_QUEUE_KEY:'development'};
for(const [action,outcome] of [['join',{joined:true,formed:false}],['leave',{left:true}],['retry',{formed:true}],['checkin',{sessionStatus:'active'}]]){
 const command={...scope,action};
 const result={schema:'zenith.development-command-result.v1',requestId,action,competitiveCreditConfirmed:false,...outcome};
 let attempts=0;
 const transport=async(url,init)=>{
  attempts++;assert.equal(url.href,'https://scrim-test.example.org/internal/v1/development-command');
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
console.log('Development mutation adapter validates all four actions, default denial, response scope and no retry.');
