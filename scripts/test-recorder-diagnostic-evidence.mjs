import assert from "node:assert/strict";
import {parseRecorderJournal} from "../backend/api/src/recorder-journal-parser.js";

// Synthetic current-run observations: no TeamsMM context, no official score
// or DNF semantics. These are contract tests, not native game traces.
function journal(entries) {
  const events = entries.map(([kind, data], sequence) => ({
    sequence, kind, data, capturedAtMs: String(sequence * 25)
  }));
  return {schemaVersion:1, source:"zenith-recorder", sessionId:"fixture",
    recordingId:"diagnostic-fixture", complete:true, eventCount:events.length, events};
}
const context = {mapUid:"map-fixture", roundIndex:0, roundActive:true};
const identity = {identityKey:"login:racer", raceStartTime:100, spawnIndex:1};
const fixture = [
  ["session_open", {observedRoomId:"server-a",roomIdentifierType:"server_login"}],
  ["room_identity_observation", {source:"native_server_info_and_club_probe",
    serverLogin:"server-a",serverName:"Example",clubId:123,stableRoomId:"not-authoritative"}],
  ["map_observed",{mapUid:context.mapUid}],
  ["round_begin",{...context,partialStart:false}],
  ["race_context_observation",{...context,source:"mlfeed_race_clock_only",
    rulesStartTimeMs:100,rulesEndTimeMs:500,warmupSignal:null}],
  ["race_context_observation",{...context,source:"mlfeed_race_clock_only",
    rulesStartTimeMs:200,rulesEndTimeMs:600,warmupSignal:null}],
  ["player_observation",{...context,...identity,playerIsRacing:true,
    participantEvidence:"race_activity_observed_in_segment",reportedFinished:false,
    reportedEliminated:false,teamNumber:0,roundPoints:0,totalPoints:0}],
  ["elimination_observation",{...context,...identity,source:"mlfeed_elimination_signal",
    reportedEliminated:true,reportedFinished:false,roundPoints:0,totalPoints:0,dnf:true}],
  ["elimination_observation",{...context,...identity,spawnIndex:2,
    source:"mlfeed_elimination_signal",reportedEliminated:true}],
  ["finish_order_observation",{...context,source:"mlfeed_reported_finish_order",
    reportedFinishOrder:["other"],reportedFinishOrderTruncated:true}],
  ["round_end",{...context,boundary:"ui_end_round",interrupted:false}],
  ["capture_stopped",{}],
];

const parsed = parseRecorderJournal(journal(fixture));
const round = parsed.maps[0].rounds[0];
assert.equal(parsed.publicationReady,false);
assert.equal(parsed.roomIdentityObservations[0].clubId,123);
assert.equal(parsed.roomIdentityObservations[0].stableRoomId,null);
assert.equal(parsed.roomIdentityObservations[0].official,false);
assert.equal(round.raceClockObservations.length,2);
assert.equal(round.classification.kind,"unresolved");
assert.equal(round.classificationContext.length,0);
assert.equal(round.players.length,1);
assert.equal(round.players[0].eliminationObservation.sequence,7);
assert.equal(round.players[0].eliminationObservation.dnf,null);
assert.equal(round.reconstruction.players[0].finishTimeMs,null);
assert.equal(round.reconstruction.players[0].observedFinishPosition,null);
assert.equal(round.reportedFinishOrderTruncated,true);

// Old archives still parse without any new optional diagnostic fields.
const old = parseRecorderJournal(journal(fixture.filter(([kind]) =>
  !["room_identity_observation","race_context_observation","elimination_observation",
    "finish_order_observation"].includes(kind))));
assert.equal(old.roomIdentityObservations,undefined);
assert.equal(old.maps[0].rounds[0].raceClockObservations,undefined);
assert.equal(old.maps[0].rounds[0].players[0].eliminationObservation,undefined);
assert.equal(old.maps[0].rounds[0].classification.kind,"unresolved");
// Modern source no longer runs the debug declaration probe; preserve older
// reports but never accept a club identifier in the plain native metadata path.
const modernFixture = fixture.map(([kind, data]) => [kind,
  kind === "room_identity_observation" ? {...data, source:"native_server_info"} : data]);
const modern = parseRecorderJournal(journal(modernFixture));
assert.equal(modern.roomIdentityObservations[0].clubId,null);
assert.equal(modern.roomIdentityObservations[0].stableRoomId,null);
assert.equal(modern.publicationReady,false);
const optionalFailure = fixture.slice();
optionalFailure.splice(4, 0, ["optional_adapter_unavailable", {...context,reason:"team_context"}]);
const failedAdapter = parseRecorderJournal(journal(optionalFailure));
assert.equal(failedAdapter.eventCounts.optional_adapter_unavailable,1);
assert.ok(failedAdapter.warnings.some(w => w.code === "optional_adapter_unavailable"));
assert.equal(failedAdapter.maps[0].rounds[0].classification.kind,"unresolved");
assert.equal(failedAdapter.publicationReady,false);
console.log("Recorder diagnostic evidence: 4 fixture cases passed (no scoring authority)");
