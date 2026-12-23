// Hagrid-inspired weekly availability primitives, independent of Discord and D1.
// UTC epoch seconds are canonical; the Activity projects the grid in local time.
// A player's report is advisory only. Only explicitly submitted team slots go
// into findCommonTeamStarts; an aggregate heatmap never authorizes scheduling.
export const AVAILABILITY_SLOT_SECONDS = 30 * 60;
export const BETA_MATCH_DURATION_MINUTES = 60;
const MAX_WINDOW_SECONDS = 31 * 24 * 60 * 60;
const safeInt = value => Number.isSafeInteger(value);
const fail = () => { throw Error("invalid_availability"); };

function validateWindow(window) {
  const {startsAt, endsAt} = window ?? {};
  if (!safeInt(startsAt) || !safeInt(endsAt) || startsAt < 0 ||
      endsAt <= startsAt || endsAt - startsAt > MAX_WINDOW_SECONDS ||
      startsAt % AVAILABILITY_SLOT_SECONDS || endsAt % AVAILABILITY_SLOT_SECONDS) fail();
  return {startsAt, endsAt};
}

// A null report means no submission. An explicit empty list means unavailable.
// State 1 = available; state 2 = preferred (display only, not extra authority).
export function normalizeAvailabilitySlots(value, window) {
  const {startsAt, endsAt} = validateWindow(window);
  if (!Array.isArray(value) || value.length > (endsAt-startsAt)/AVAILABILITY_SLOT_SECONDS) fail();
  const slots = new Map();
  for (const entry of value) {
    const {startAt, state} = entry ?? {};
    if (!safeInt(startAt) || startAt < startsAt ||
        startAt + AVAILABILITY_SLOT_SECONDS > endsAt ||
        startAt % AVAILABILITY_SLOT_SECONDS || ![1,2].includes(state)) fail();
    if (slots.has(startAt) && slots.get(startAt) !== state) fail();
    slots.set(startAt, state);
  }
  return [...slots].sort((a,b)=>a[0]-b[0]).map(([startAt,state])=>({startAt,state}));
}

// The calling service supplies only currently authorized competitive roster
// identities for the exact team/division. Out-of-roster reports do not count.
export function summarizeRosterAvailability(rosterTmids, reports, window) {
  const {startsAt, endsAt} = validateWindow(window);
  if (!Array.isArray(rosterTmids) || !Array.isArray(reports) ||
      rosterTmids.some(id=>!safeInt(id)||id<1) ||
      new Set(rosterTmids).size!==rosterTmids.length) fail();
  const roster = new Set(rosterTmids), submitted = new Map();
  for (const report of reports) {
    const id = report?.tmidNumber;
    if (!safeInt(id) || id<1) fail();
    if (!roster.has(id)) continue;
    if (submitted.has(id)) fail();
    submitted.set(id,new Map(normalizeAvailabilitySlots(report.slots,window)
      .map(({startAt,state})=>[startAt,state])));
  }
  const cells=[];
  for(let startAt=startsAt;startAt<endsAt;startAt+=AVAILABILITY_SLOT_SECONDS){
    let available=0,preferred=0;
    for(const slots of submitted.values()){
      const state=slots.get(startAt);
      if(state===1||state===2)available++;
      if(state===2)preferred++;
    }
    cells.push({startAt,available,preferred,submitted:submitted.size,roster:roster.size});
  }
  return {cells,missingTmids:rosterTmids.filter(id=>!submitted.has(id)).sort((a,b)=>a-b)};
}

// Both sides must explicitly submit availability, including an explicit
// empty report when no times work. Missing is distinct from no overlap.
// Every candidate must fit the entire configured duration inside both
// submitted sets and the authoritative fixture play window.
export function findCommonTeamStarts({homeSlots,awaySlots,window,earliestStartAt,
  durationMinutes=BETA_MATCH_DURATION_MINUTES}={}){
  const {startsAt,endsAt}=validateWindow(window);
  if(!safeInt(earliestStartAt)||earliestStartAt<0||
      !safeInt(durationMinutes)||durationMinutes<30||durationMinutes>24*60||durationMinutes%30)fail();
  const home=homeSlots==null?null:normalizeAvailabilitySlots(homeSlots,window);
  const away=awaySlots==null?null:normalizeAvailabilitySlots(awaySlots,window);
  if(home===null||away===null)return {state:"awaiting_submissions",starts:[]};
  const mutual=new Set(away.map(s=>s.startAt));
  const common=new Set(home.filter(s=>mutual.has(s.startAt)).map(s=>s.startAt));
  const durationSeconds=durationMinutes*60;
  const starts=[];
  for(const startAt of common){
    if(startAt<Math.max(startsAt,earliestStartAt)||startAt+durationSeconds>endsAt)continue;
    let complete=true;
    for(let offset=0;offset<durationSeconds;offset+=AVAILABILITY_SLOT_SECONDS){
      if(!common.has(startAt+offset)){complete=false;break;}
    }
    if(complete)starts.push(startAt);
  }
  return {state:starts.length?"overlap":"no_overlap",starts};
}
