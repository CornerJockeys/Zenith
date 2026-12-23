import test from "node:test";
import assert from "node:assert/strict";
import {normalizeAvailabilitySlots,summarizeRosterAvailability,findCommonTeamStarts,
  AVAILABILITY_SLOT_SECONDS,BETA_MATCH_DURATION_MINUTES} from "../backend/api/src/scheduling/availability.js";

const t=s=>Date.parse(s)/1000;
const startsAt=t("2026-10-26T04:00:00Z"),endsAt=t("2026-11-02T05:00:00Z");
const window={startsAt,endsAt}; // Eastern fall-back week: 169h, not 168.
const h=AVAILABILITY_SLOT_SECONDS;
const s=(startAt,state=1)=>({startAt,state});
const args={window,earliestStartAt:startsAt};

test("UTC full-day grid retains distinct repeated DST hour and rejects malformed/out-of-window slots",()=>{
 const first=t("2026-11-01T05:00Z"),second=t("2026-11-01T06:00Z");
 assert.deepEqual(normalizeAvailabilitySlots([s(second,2),s(first),s(first)],window),[s(first),s(second,2)]);
 for(const slots of [[s(startsAt-1)],[s(endsAt)],[s(startsAt+1)],[s(first,3)],[s(first),s(first,2)]])
   assert.throws(()=>normalizeAvailabilitySlots(slots,window),/invalid_availability/);
 assert.throws(()=>normalizeAvailabilitySlots([],{startsAt,endsAt:startsAt}),/invalid_availability/);
});

test("heatmap counts only roster reports; explicit unavailable is not missing; preferred is advisory",()=>{
 const view=summarizeRosterAvailability([3,2,1],[
   {tmidNumber:1,slots:[s(startsAt,2),s(startsAt+h)]},
   {tmidNumber:2,slots:[]},
   {tmidNumber:9,slots:[s(startsAt,2)]}
 ],window);
 assert.equal(view.cells.length,338);
 assert.deepEqual(view.cells[0],{startAt:startsAt,available:1,preferred:1,submitted:2,roster:3});
 assert.deepEqual(view.missingTmids,[3]);
 assert.throws(()=>summarizeRosterAvailability([1,1],[],window),/invalid_availability/);
 assert.throws(()=>summarizeRosterAvailability([1],[{tmidNumber:1,slots:[]},{tmidNumber:1,slots:[]}],window),/invalid_availability/);
});

test("missing team submission is not an overlap failure; empty explicit submission is",()=>{
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots:null,awaySlots:[]}),{state:"awaiting_submissions",starts:[]});
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots:[],awaySlots:[]}),{state:"no_overlap",starts:[]});
});

test("60-minute minimum, no gap, no inferred acceptance, full window and future fence",()=>{
 assert.equal(BETA_MATCH_DURATION_MINUTES,60);
 const homeSlots=[s(startsAt),s(startsAt+h,2),s(startsAt+2*h),s(startsAt+4*h)];
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots,awaySlots:[s(startsAt),s(startsAt+2*h),s(startsAt+4*h)]}),{state:"no_overlap",starts:[]});
 const awaySlots=[s(startsAt),s(startsAt+h),s(startsAt+2*h,2),s(startsAt+4*h)];
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots,awaySlots}),{state:"overlap",starts:[startsAt,startsAt+h]});
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots,awaySlots,earliestStartAt:startsAt+1}),{state:"overlap",starts:[startsAt+h]});
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots:[s(endsAt-h)],awaySlots:[s(endsAt-h)]}),{state:"no_overlap",starts:[]});
 assert.deepEqual(findCommonTeamStarts({...args,homeSlots,awaySlots,durationMinutes:90}),{state:"overlap",starts:[startsAt]});
 assert.throws(()=>findCommonTeamStarts({...args,homeSlots,awaySlots,durationMinutes:45}),/invalid_availability/);
});
