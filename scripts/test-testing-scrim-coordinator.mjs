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
