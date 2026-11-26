// Pure validation. Local date boundaries are in America/New_York; endDate is exclusive.
const dateFormat=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
export function easternMidnight(date){
 if(typeof date!=="string"||!/^20\d{2}-\d{2}-\d{2}$/.test(date))throw Error("invalid_calendar_date");
 const utc=Date.parse(date+"T00:00:00Z");
 if(!Number.isFinite(utc)||new Date(utc).toISOString().slice(0,10)!==date)throw Error("invalid_calendar_date");
 for(const hours of [4,5]){
  const candidate=utc+hours*3600000;
  const p=Object.fromEntries(dateFormat.formatToParts(candidate).map(x=>[x.type,x.value]));
  if(p.year+"-"+p.month+"-"+p.day===date&&p.hour==="00"&&p.minute==="00")return candidate/1000;
 }
 throw Error("invalid_calendar_boundary");
}
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const fail=code=>{throw Error(code);};
function bounds(x){if(!object(x)||!integer(x.min,0,240)||!integer(x.max,x.min,240))fail("invalid_pair_bounds");return {min:x.min,max:x.max};}
export function normalizeCalendar(value){
 if(!object(value)||!Array.isArray(value.weeks)||value.weeks.length<1||value.weeks.length>24||!Array.isArray(value.divisions)||value.divisions.length<1||value.divisions.length>8)fail("invalid_calendar");
 const weeks=value.weeks.map(w=>{
  if(!object(w)||!key(w.key)||!["regular","bye","break","playoffs","event"].includes(w.kind))fail("invalid_calendar_week");
  const startsAt=easternMidnight(w.startDate),endsAt=easternMidnight(w.endDate);
  const deadlineAt=w.deadlineDate==null?endsAt:easternMidnight(w.deadlineDate);
  if(endsAt<=startsAt||endsAt-startsAt>32*86400||deadlineAt<startsAt||deadlineAt>endsAt)fail("invalid_calendar_window");
  return {key:w.key,kind:w.kind,startDate:w.startDate,endDate:w.endDate,deadlineDate:w.deadlineDate??w.endDate,startsAt,endsAt,deadlineAt};
 }).sort((a,b)=>a.startsAt-b.startsAt);
 if(new Set(weeks.map(w=>w.key)).size!==weeks.length||weeks.some((w,i)=>i>0&&w.startsAt<weeks[i-1].endsAt))fail("overlapping_calendar_weeks");
 const regular=weeks.filter(w=>w.kind==="regular");
 if(!regular.length)fail("regular_weeks_required");
 const divisions=value.divisions.map(d=>{
  if(!object(d)||!key(d.key)||!Array.isArray(d.teams)||d.teams.length<2||d.teams.length>24||!object(d.weeklyQuotas)||!object(d.constraints))fail("invalid_calendar_division");
  const teams=d.teams.map(t=>{if(!object(t)||!key(t.key)||!key(t.conference))fail("invalid_calendar_team");return {key:t.key,conference:t.conference};}).sort((a,b)=>a.key.localeCompare(b.key));
  const teamKeys=new Set(teams.map(t=>t.key));
  if(teamKeys.size!==teams.length)fail("duplicate_calendar_team");
  const weeklyQuotas={};let fixtureCount=0;
  const byeCounts=new Map(teams.map(t=>[t.key,weeks.filter(w=>w.kind==="bye").length]));
  if(Object.keys(d.weeklyQuotas).some(k=>!regular.some(w=>w.key===k)))fail("quota_on_nonregular_week");
  for(const w of regular){
   const q=Object.hasOwn(d.weeklyQuotas,w.key)?d.weeklyQuotas[w.key]:null;
   if(!object(q)||!integer(q.default,0,Math.min(12,teams.length-1))||!object(q.overrides??{}))fail("invalid_weekly_quota");
   const overrides={};
   for(const [k,v] of Object.entries(q.overrides??{}).sort(([a],[b])=>a.localeCompare(b))){
    if(!teamKeys.has(k)||!integer(v,0,Math.min(12,teams.length-1)))fail("invalid_team_quota");
    overrides[k]=v;
   }
   let sum=0;
   for(const t of teams){const n=Object.hasOwn(overrides,t.key)?overrides[t.key]:q.default;sum+=n;if(n===0)byeCounts.set(t.key,byeCounts.get(t.key)+1);}
   if(sum%2)fail("odd_weekly_quota");
   fixtureCount+=sum/2;
   weeklyQuotas[w.key]={default:q.default,overrides};
  }
  if(fixtureCount<1||fixtureCount>240)fail("fixture_count_out_of_bounds");
  const c=d.constraints;
  if(!integer(c.maxByeWeeks,0,24)||!integer(c.minUniqueOpponents,0,teams.length-1))fail("invalid_division_constraints");
  if([...byeCounts.values()].some(n=>n>c.maxByeWeeks))fail("too_many_bye_weeks");
  const rivalries=(c.rivalries??[]);
  if(!Array.isArray(rivalries)||rivalries.length>276)fail("invalid_rivalries");
  const seen=new Set();
  const normalizedRivalries=rivalries.map(r=>{
   if(!object(r)||!Array.isArray(r.teams)||r.teams.length!==2||r.teams[0]===r.teams[1]||r.teams.some(t=>!teamKeys.has(t)))fail("invalid_rivalry");
   const pair=[...r.teams].sort(),id=JSON.stringify(pair);
   if(seen.has(id))fail("duplicate_rivalry");seen.add(id);
   return {teams:pair,...bounds(r)};
  }).sort((a,b)=>JSON.stringify(a.teams).localeCompare(JSON.stringify(b.teams)));
  return {key:d.key,teams,weeklyQuotas,constraints:{sameConference:bounds(c.sameConference),crossConference:bounds(c.crossConference),crossConferenceGames:bounds(c.crossConferenceGames),maxByeWeeks:c.maxByeWeeks,minUniqueOpponents:c.minUniqueOpponents,rivalries:normalizedRivalries}};
 }).sort((a,b)=>a.key.localeCompare(b.key));
 if(new Set(divisions.map(d=>d.key)).size!==divisions.length)fail("duplicate_calendar_division");
 return {timeZone:"America/New_York",weeks,divisions};
}
