// Caller supplies authorized, eligible players and UTC availability windows.
// Missing data is unknown, not free time. No automatic scheduling or eligibility claims.
const int=Number.isSafeInteger;
export function findSchedulingCandidates({startsAt,endsAt,durationSeconds,stepSeconds=1800,home,away,homeRequired,awayRequired,limit=20}){
 if(!int(startsAt)||!int(endsAt)||endsAt<=startsAt||endsAt-startsAt>32*86400||!int(durationSeconds)||durationSeconds<300||durationSeconds>86400||!int(stepSeconds)||stepSeconds<300||stepSeconds>3600||!int(limit)||limit<1||limit>100)throw Error("invalid_candidate_window");
 const seen=new Set();
 function normalizeSide(players,required){
  if(!Array.isArray(players)||players.length>24||!int(required)||required<1||required>24)throw Error("invalid_candidate_roster");
  return players.map(p=>{
   if(!int(p?.tmid)||p.tmid<1||seen.has(p.tmid)||!Array.isArray(p.windows)||p.windows.length>128)throw Error("invalid_candidate_player");
   seen.add(p.tmid);
   const sorted=p.windows.map(w=>{
    if(!int(w?.startsAt)||!int(w?.endsAt)||w.endsAt<=w.startsAt)throw Error("invalid_availability_window");
    return {startsAt:Math.max(w.startsAt,startsAt),endsAt:Math.min(w.endsAt,endsAt)};
   }).filter(w=>w.endsAt>w.startsAt).sort((a,b)=>a.startsAt-b.startsAt||a.endsAt-b.endsAt);
   const windows=[];
   for(const w of sorted){
    const last=windows.at(-1);
    if(last&&last.endsAt>=w.startsAt)last.endsAt=Math.max(last.endsAt,w.endsAt);
    else windows.push({...w});
   }
   return {tmid:p.tmid,windows};
  });
 }
 const h=normalizeSide(home,homeRequired),a=normalizeSide(away,awayRequired);
 const count=(players,start,end)=>players.filter(p=>p.windows.some(w=>w.startsAt<=start&&w.endsAt>=end)).length;
 const candidates=[];
 for(let start=Math.ceil(startsAt/stepSeconds)*stepSeconds;start+durationSeconds<=endsAt;start+=stepSeconds){
  const end=start+durationSeconds,hc=count(h,start,end),ac=count(a,start,end);
  if(hc<homeRequired||ac<awayRequired)continue;
  candidates.push({startsAt:start,endsAt:end,homeAvailable:hc,awayAvailable:ac,minimumSurplus:Math.min(hc-homeRequired,ac-awayRequired)});
 }
 candidates.sort((x,y)=>y.minimumSurplus-x.minimumSurplus||(y.homeAvailable+y.awayAvailable)-(x.homeAvailable+x.awayAvailable)||x.startsAt-y.startsAt);
 return {candidates:candidates.slice(0,limit),totalCandidates:candidates.length,homeReported:h.filter(p=>p.windows.length>0).length,awayReported:a.filter(p=>p.windows.length>0).length};
}
