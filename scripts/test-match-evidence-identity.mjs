import test from "node:test";
import assert from "node:assert/strict";
import {inspectRecordingRoom,buildParticipantResolver,roomIdentity} from "../backend/api/src/match-evidence-identity.js";
const s={match:{matchId:"m",seasonId:"s",scheduleVersion:1},expectedRoom:{serverLogin:"server-1",roomName:"Match room",status:"ready",activityId:"activity"}};
const raw=(login,extra={})=>({source:"zenith-recorder",sessionId:"m",events:[
 {kind:"session_open",data:{roomIdentifierType:"server_login",observedRoomId:login,expectedRoomId:login}},
 {kind:"room_context",data:{requestedSessionId:"m",sessionType:"matches",observedServerLogin:login,observedRoomName:"Match room",...extra}}]});
test("server login compared with locked assignment, not client claim",()=>{
 assert.deepEqual(inspectRecordingRoom(raw("server-1"),s),[]);
 assert.ok(inspectRecordingRoom(raw("server-2"),s).some(f=>f.code==="recording_server_login_mismatch"&&f.severity==="block"));
 assert.ok(inspectRecordingRoom(raw(null),s).some(f=>f.code==="recording_room_identity_unavailable"));
 assert.ok(inspectRecordingRoom({...raw("server-1"),sessionId:"other"},s).some(f=>f.code==="recording_match_identity_mismatch"));
 assert.ok(inspectRecordingRoom(raw("server-1",{observedServerLogin:"server-2"}),s).some(f=>f.code==="recording_room_observations_conflict"));
 assert.ok(inspectRecordingRoom(raw("server-1",{observedRoomName:"Different"}),s).some(f=>f.code==="recording_room_name_differs"&&f.severity==="review"));
 assert.equal(roomIdentity(s.expectedRoom),roomIdentity({...s.expectedRoom,status:"closed",updatedAt:123}));
});
test("stable identities cannot silently fall back to name; unique podium bridge allowed",()=>{
 const a={name:"Same",login:"account-a",franchiseKey:"h"},b={name:"Same",login:"account-b",franchiseKey:"a"};
 const resolve=buildParticipantResolver([a,b],{strict:true});
 assert.equal(resolve({name:"Same",login:"account-a"}).entry,a);
 assert.equal(resolve({name:"Same",login:"unknown"}).entry,null);
 assert.equal(resolve({name:"Same"}).code,"participant_identity_ambiguous");
 assert.equal(resolve({name:"Old"},[{name:"Old",wsid:"account-b"}]).entry,b);
 assert.equal(resolve({login:"account-a",wsid:"account-b"}).code,"participant_identity_conflict");
 assert.equal(buildParticipantResolver([a],{strict:true})({name:"Same"}).code,"participant_stable_identity_required");
 assert.equal(buildParticipantResolver([a])({name:"Same"}).entry,a);
});

test("reported room is not native authority; scrim session identity is distinct from match context",()=>{
 const reported={...s.expectedRoom,authority:"reported_only",planId:"plan-1",scopeToken:"1"};
 const snapshot={...s,sessionType:"scrims",expectedRoom:reported};
 const observed=raw("server-1",{sessionType:"scrims",backendContext:{sessionId:"m",sessionType:"scrims",seasonId:"s",scheduleVersion:1,expectedRoom:{planId:"plan-1"}}});
 const findings=inspectRecordingRoom(observed,snapshot);
 assert.deepEqual(findings.map(x=>x.code),["room_provider_authority_uncommissioned"]);
 assert.ok(inspectRecordingRoom(observed,{...snapshot,expectedRoom:{...reported,stale:true}}).some(x=>x.code==="expected_room_scope_stale"&&x.severity==="block"));
 assert.ok(inspectRecordingRoom(observed,{...snapshot,expectedRoom:{...reported,planId:"plan-2"}}).some(x=>x.code==="recording_cached_context_mismatch"));
 assert.ok(inspectRecordingRoom({maps:[]},snapshot).some(x=>x.code==="room_provider_authority_uncommissioned"));
 assert.notEqual(roomIdentity(reported),roomIdentity({...reported,scopeToken:"2"}));
 assert.equal(roomIdentity(reported),roomIdentity({...reported,status:"closed",assignmentRevision:2}));
});
