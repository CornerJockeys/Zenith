// Regression derived from a real Zenith Recorder 0.0.13 manual capture.
// Private player/account/server identifiers were replaced; event ordering,
// timing, map UIDs and observation semantics were preserved.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseRecorderJournal,RECORDER_OBSERVATION_FORMAT,isObservationOnly} from '../backend/api/src/recorder-journal-parser.js';
import {inspectRecorderScrimCandidate} from '../backend/api/src/recorder-scrim-candidate.js';

const path=new URL('../backend/api/test-fixtures/zenith-recorder-v001-sanitized.json',import.meta.url);
const source=JSON.parse(await readFile(path,'utf8'));
assert.equal(source.source,'zenith-recorder');
assert.equal(source.schemaVersion,1);
assert.equal(source.complete,true);
assert.equal(source.eventCount,64);
assert.deepEqual(source.events.map(e=>e.sequence),Array.from({length:64},(_,i)=>i));
assert.deepEqual(source.events.filter(e=>e.kind==='finish_observation').map(e=>e.data.finishTimeMs),[16829,12136]);
assert.equal(source.events.filter(e=>e.kind==='round_begin').length,2);
assert.ok(source.events.some(e=>e.kind==='round_interrupted'));
assert.ok(source.events.some(e=>e.kind==='observation_gap'));
assert.ok(source.events.some(e=>e.kind==='room_context'&&e.data.instanceValidation==='not_currently_validated'));

const parsed=parseRecorderJournal(source);
assert.equal(parsed.format,RECORDER_OBSERVATION_FORMAT);
assert.equal(isObservationOnly(parsed),true);
assert.equal(parsed.publicationReady,false);
assert.equal(parsed.eventCount,64);
assert.equal(parsed.maps.length,2);
assert.deepEqual(parsed.maps.map(m=>m.uid),[
 'vqxvpntW8rkSOgOfJwsTaH3_Jrj','ofv23ZZIZM4xrWWWeFg2EG4ex0i'
]);
assert.deepEqual(parsed.maps.map(m=>m.rounds.length),[1,1]);
assert.equal(parsed.maps[0].rounds[0].partialStart,true);
assert.equal(parsed.maps[1].rounds[0].interrupted,true);
assert.equal(parsed.maps[0].rounds[0].finishes.length,1);
assert.equal(parsed.maps[1].rounds[0].finishes.length,1);
assert.equal(parsed.maps[0].rounds[0].finishes[0].finishTimeMs,16829);
assert.equal(parsed.maps[1].rounds[0].finishes[0].finishTimeMs,12136);
assert.equal(parsed.roomContext.sessionType,'matches');
assert.equal(parsed.roomContext.backendContextAvailable,false);
assert.ok(parsed.warnings.some(w=>w.code==='partial_round_start'));
assert.ok(parsed.warnings.some(w=>w.code==='observation_gap'));
for(const map of parsed.maps){
 assert.equal(map.reconstruction.official,false);
 assert.equal(map.reconstruction.finalTeamScores,null);
 assert.equal(map.reconstruction.winningTeam,null);
 for(const round of map.rounds)assert.equal(round.reconstruction.official,false);
}
// A real recording of one participant is NOT a legitimate four-player
// 2v2 score and cannot become one merely because a frozen plan is supplied.
const plan={maps:parsed.maps.map((m,i)=>({order:i+1,key:'map-'+i,uid:m.uid})),
 participants:Array.from({length:4},(_,i)=>({tmidNumber:i+1,accountId:i===0?'11111111-2222-4333-8444-555555555555':'22222222-2222-4333-8444-55555555555'+i,side:i<2?'A':'B'}))};
const candidate=inspectRecorderScrimCandidate(parsed,plan,{scoring:true,rules:{mapCount:2}});
assert.equal(candidate.competitiveCreditAllowed,false);
assert.equal(candidate.scoringVerified,false);
assert.equal(candidate.status,'review');
assert.equal(candidate.candidate,null);
assert.ok(candidate.findings.length>0);

// Sequence tampering and incorrect event counts are invalid, not repairable.
const badCount=structuredClone(source);badCount.eventCount=65;
assert.throws(()=>parseRecorderJournal(badCount),/invalid_recorder_journal/);
const badOrder=structuredClone(source);badOrder.events[12].sequence=13;
assert.throws(()=>parseRecorderJournal(badOrder),/invalid_recorder_journal/);
console.log('Real Recorder 0.0.13 fixture: parser structure preserved, interrupted/partial rounds unverified, score/credit denied.');
