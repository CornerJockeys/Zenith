import assert from 'node:assert/strict';
import {handleTestingScrimCoordinator} from '../backend/api/src/testing/scrim-coordinator.js';

const token='a'.repeat(64),operator='b'.repeat(64),signing='c'.repeat(64);
const raw=Object.freeze({
 ZENITH_COMPETITION_ENVIRONMENT:'testing',
 TEST_SCRIM_COORDINATOR_ENABLED:'true',TEST_SCRIM_COORDINATOR_TOKEN:token,
 TEST_RECORDER_OPERATOR_TOKEN:operator,TEST_RECORDER_SIGNING_SECRET:signing
});
const isolated=Object.freeze({
 ZENITH_COMPETITION_ENVIRONMENT:'testing',OPS_CONTROL_DB:{},RECORDINGS_BUCKET:{}
});
const url=path=>new URL('https://zenith-api-test.example.test'+path);
const request=(path,auth='Bearer '+token,method='POST')=>new Request(url(path),{
 method,headers:{authorization:auth,'content-type':'application/json'},
 ...(method==='POST'?{body:'{}'}:{})
});
const route='/v1/internal/scrim-intake/admission/check';

assert.equal(await handleTestingScrimCoordinator(request('/v1/sandbox/health'),url('/v1/sandbox/health'),raw,isolated,'zenith'),null);

for(const [changes,bindings] of [
 [{TEST_SCRIM_COORDINATOR_ENABLED:'false'},isolated],
 [{ZENITH_COMPETITION_ENVIRONMENT:'production'},isolated],
 [{TEST_SCRIM_COORDINATOR_TOKEN:operator},isolated],
 [{TEST_SCRIM_COORDINATOR_TOKEN:'short'},isolated],
 [{SCRIM_COORDINATOR_TOKEN:token},isolated],
 [{}, {...isolated,OPS_CONTROL_DB:null}],
 [{OPS_CONTROL_DB:{}},isolated]
]){
 const response=await handleTestingScrimCoordinator(request(route),url(route),{...raw,...changes},bindings,'zenith');
 assert.equal(response.status,503,'Unsafe or incomplete test configuration must fail closed');
 assert.equal((await response.json()).error,'test_scrim_coordinator_unavailable');
}
const badAuth=await handleTestingScrimCoordinator(request(route,'Bearer '+operator),url(route),raw,isolated,'zenith');
assert.equal(badAuth.status,401);
assert.equal((await badAuth.json()).error,'unauthorized');

for(const badPath of ['/v1/internal/scrim-intake/session/room-sync','/v1/internal/scrim-intake/session/room-report','/v1/internal/scrim-intake/session/room-availability','/v1/internal/scrim-intake/session/room-interruption-authorization','/v1/internal/scrim-intake/session/unknown']){
 const response=await handleTestingScrimCoordinator(request(badPath),url(badPath),raw,isolated,'zenith');
 assert.equal(response.status,404,'No provider or unsanctioned operation in test coordinator');
}
const noQuery=await handleTestingScrimCoordinator(request(route+'?unsafe=1'),url(route+'?unsafe=1'),raw,isolated,'zenith');
assert.equal(noQuery.status,404);
const valid=await handleTestingScrimCoordinator(request(route),url(route),raw,isolated,'zenith');
assert.equal(valid.status,400,'Valid auth must reach existing coordinator input validation');
assert.equal((await valid.json()).error,'invalid_scrim_participants');
console.log('Isolated manual scrim coordinator route, authentication and production-denial checks passed.');

 
// Exercise a successful manual/no-room development lifecycle through the real
// coordinator handler, not merely its route regex and invalid-body response.
// The synthetic DB observes only the room-close fence, never production state.
let fence=null, writes=0;
const db={
 prepare(sql){
  let args=[];
  return {
   bind(...v){args=v;return this;},
   async first(){
    if(sql.startsWith('SELECT * FROM scrim_recording_room_close_fences'))return fence;
    throw Error('unexpected query: '+sql);
   },
   async run(){
    assert.ok(sql.startsWith('INSERT INTO scrim_recording_room_close_fences'));
    assert.equal(args[0],'zenith');
    assert.equal(args[1],'sandbox-scrim-one');
    if(fence)throw Error('duplicate fence should be idempotent');
    writes++;
    fence={plan_id:args[2],room_revision:args[3],room_request_id:args[4],closed_at:args[5]};
    return {success:true};
   }
  };
 }
};
const closingPath='/v1/internal/scrim-intake/sandbox-scrim-one/close';
const body={roomFence:{planId:null,revision:0,requestId:null}};
const closeRequest=()=>new Request(url(closingPath),{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
const bound={...isolated,OPS_CONTROL_DB:db};
const firstClose=await handleTestingScrimCoordinator(closeRequest(),url(closingPath),raw,bound,'zenith');
assert.equal(firstClose.status,200);
const ack=await firstClose.json();
assert.equal(ack.scrimId,'sandbox-scrim-one');
assert.equal(ack.status,'closed');
assert.deepEqual(ack.roomFence,body.roomFence);
const repeated=await handleTestingScrimCoordinator(closeRequest(),url(closingPath),raw,bound,'zenith');
assert.equal(repeated.status,200);
assert.deepEqual((await repeated.json()).roomFence,body.roomFence);
assert.equal(writes,1,'Duplicate identical close must not create a second fence');
const malformed=new Request(url(closingPath),{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({roomFence:{planId:'forged',revision:0,requestId:null}})});
const deniedClose=await handleTestingScrimCoordinator(malformed,url(closingPath),raw,bound,'zenith');
assert.equal(deniedClose.status,400);
assert.equal(writes,1);
console.log('Manual no-room close is acknowledged idempotently; malformed room fences are rejected.');

 
// The authenticated production Activity bridge must write only to sandbox D1.
// Use a fake DB that tracks the setting and audit batch, including the external
// actor reference (production TMIDs must not enter sandbox player FK columns).
const {handleSandboxScrimAdmin,sandboxScrimAdmin}=await import('../backend/api/src/testing/scrim-admin.js');
const adminSecret='d'.repeat(64),actor='123456789012345678',productionTmid=842;
let stored=null,audits=[],batches=0,failBatch=false;
const controlDb={
 prepare(sql){let args=[];return {
  bind(...values){args=values;return this;},
  async all(){assert.match(sql,/FROM league_settings/);assert.deepEqual(args,['zenith']);return {results:stored===null?[]:[{setting_key:'scrim.operational_state',setting_json:JSON.stringify(stored)}]};},
  statement(){return {sql,args};}
 };},
 async batch(statements){
  if(failBatch)throw Error('batch failed');
  assert.equal(statements.length,2);
  const [setting,audit]=statements.map(x=>x.statement());
  assert.match(setting.sql,/INSERT INTO league_settings/);assert.equal(setting.args[0],'zenith');
  assert.equal(setting.args[1],'scrim.operational_state');assert.equal(setting.args[3],null);
  assert.match(audit.sql,/INSERT INTO ops_audit_events/);assert.equal(audit.args[4],actor);
  assert.equal(audit.args[5],'activity.testing');assert.equal(JSON.parse(audit.args[6]).productionTmid,productionTmid);
  stored=JSON.parse(setting.args[2]);audits.push(JSON.parse(audit.args[6]));batches++;
  return [{success:true},{success:true}];
 }
};
const controlRaw={...raw,TEST_CONTROL_DB:controlDb,TEST_RECORDINGS_BUCKET:{},TEST_SCRIM_ADMIN_SECRET:adminSecret};
const controlEnv={...isolated,OPS_CONTROL_DB:controlDb,RECORDINGS_BUCKET:controlRaw.TEST_RECORDINGS_BUCKET};
const controlPath='/v1/sandbox/admin/scrim-operational-state';
const statePath='/v1/internal/scrim-intake/admission/operational-state';
const adminPayload={action:'write',actor,productionTmid,leagueId:'zenith',issuedAt:Math.floor(Date.now()/1000),value:'enabled'};
const adminCall=(payload=adminPayload,secret=adminSecret,rawEnv=controlRaw,binding=controlEnv,path=controlPath)=>handleSandboxScrimAdmin(new Request(url(path),{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify(payload)}),url(path),rawEnv,binding,'zenith');
const prod={ZENITH_COMPETITION_ENVIRONMENT:'production',OPS_CONTROL_DB:{},TEST_SCRIM_ADMIN_SECRET:adminSecret,
 TEST_PANEL_SANDBOX:{async fetch(target,init){assert.equal(init.redirect,'manual');assert.equal(new URL(target).pathname,controlPath);return handleSandboxScrimAdmin(new Request(target,init),new URL(target),controlRaw,controlEnv,'zenith');}}};
const readState=async()=>{
 const r=await handleTestingScrimCoordinator(request(statePath),url(statePath),controlRaw,controlEnv,'zenith');
 assert.equal(r.status,200);const b=await r.json();assert.equal(b.schema,'zenith.scrim-operational-state.v1');assert.equal(b.leagueId,'zenith');assert.ok(Number.isSafeInteger(b.asOf));return b.state;
};
assert.equal(await readState(),'disabled');
assert.equal(await sandboxScrimAdmin(prod,'zenith',actor,productionTmid),'disabled');
assert.equal((await adminCall(adminPayload,token)).status,401);
assert.equal((await adminCall(adminPayload,adminSecret,{...controlRaw,OPS_CONTROL_DB:{}})).status,503);
assert.equal((await adminCall(adminPayload,adminSecret,{...controlRaw,TEST_SCRIM_ADMIN_SECRET:token})).status,503);
assert.equal((await adminCall({...adminPayload,value:'unknown'})).status,400);
assert.equal((await adminCall({...adminPayload,leagueId:'other'})).status,400);
assert.equal((await adminCall({...adminPayload,issuedAt:0})).status,400);
assert.equal((await adminCall(adminPayload,adminSecret,controlRaw,{...controlEnv,OPS_CONTROL_DB:{}})).status,503);
assert.equal((await adminCall(adminPayload,adminSecret,controlRaw,controlEnv,controlPath+'?unsafe=1')).status,400);
assert.equal(batches,0);
for(const state of ['enabled','paused','disabled']){
 assert.equal(await sandboxScrimAdmin(prod,'zenith',actor,productionTmid,state),state);
 assert.equal(await readState(),state);
 assert.equal(await sandboxScrimAdmin(prod,'zenith',actor,productionTmid),state);
}
assert.deepEqual(audits.map(a=>a.value),['enabled','paused','disabled']);
assert.equal(batches,3);
failBatch=true;
assert.equal(await sandboxScrimAdmin(prod,'zenith',actor,productionTmid,'enabled'),null);
assert.equal(await readState(),'disabled');
assert.equal(await sandboxScrimAdmin({...prod,TEST_CONTROL_DB:{}},'zenith',actor,productionTmid),null);
assert.equal(await sandboxScrimAdmin({...prod,TEST_PANEL_SANDBOX:{fetch:async()=>Response.redirect('https://example.org',302)}},'zenith',actor,productionTmid),null);
assert.equal((await handleTestingScrimCoordinator(request(statePath,'Bearer '+adminSecret),url(statePath),controlRaw,controlEnv,'zenith')).status,401);
assert.equal((await handleTestingScrimCoordinator(request(statePath+'?x=1'),url(statePath+'?x=1'),controlRaw,controlEnv,'zenith')).status,404);
console.log('Isolated scrim operations: default-off, scoped admin writes, audit attribution, all three coordinator states, and fail-closed routing passed.');
