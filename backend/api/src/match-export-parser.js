// Derived parser for structured Trackmania exports. Preserve the original upload separately.
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const progress = p => Boolean(p?.finished || num(p?.roundPoints)>0 || num(p?.nbRespawns)>0 || (p?.respawnTimes??[]).length || (p?.cpTimes??[]).some(x=>num(x)>0));
const speeds = p => {
  const values=p?.checkpointSpeeds??p?.cpSpeeds;
  return Array.isArray(values)?values.map(v=>v!=null&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null):null;
};
function expectedFor(map,index,config) {
  const n=config.expectedParticipantsByMap?.[map.uid]??config.expectedParticipantsByMap?.[index]??config.expectedParticipants;
  if(n!=null){if(!Number.isInteger(n)||n<1)throw new TypeError("invalid_expected_participants");return {count:n,source:"configured"};}
  if(config.teamSize!=null){const teams=config.teamCount??2;if(!Number.isInteger(config.teamSize)||config.teamSize<1||!Number.isInteger(teams)||teams<1)throw new TypeError("invalid_team_configuration");return {count:config.teamSize*teams,source:"team_configuration"};}
  const count=Math.max(0,...map.rounds.filter(r=>!r?.isOnPodium).map(r=>(r.players??[]).filter(p=>p.finished===true).length));
  return {count,source:"inferred_max_finishers"};
}
export function parseMatchExport(input,config={}) {
  if(!input||typeof input!=="object"||!Array.isArray(input.maps))throw new TypeError("invalid_match_export");
  if(!config||typeof config!=="object")throw new TypeError("invalid_parser_config");
  const cutoff=config.warmupNonFinishFraction??0.5;
  if(typeof cutoff!=="number"||cutoff<0||cutoff>1)throw new TypeError("invalid_warmup_threshold");
  // Warmups are a single match-opening prefix, never independently restarted per map.
  let competitionStarted=false;
  const maps=input.maps.map((map,mapIndex)=>{
    if(!map||!Array.isArray(map.rounds))throw new TypeError("invalid_map_rounds");
    const expected=expectedFor(map,mapIndex,config);
    const podiums=map.rounds.filter(r=>r.isOnPodium);
    const podium=podiums.at(-1)??null;
    const identities=new Map();
    // The podium is preferred for stable identities; round-only players remain discoverable.
    for(const r of [...podiums,...map.rounds.filter(r=>!r.isOnPodium)])for(const p of r.players??[]){
      const name=String(p?.name??"").trim();if(!name)continue;
      const prev=identities.get(name)??{};
      identities.set(name,{name,login:prev.login??p.login??null,accountId:prev.accountId??p.accountId??null,wsid:prev.wsid??p.wsid??null,team:prev.team??p.team??null});
    }
    const summary=new Map(),activity=new Set();
    const rounds=map.rounds.map((round,roundIndex)=>{
      const players=Array.isArray(round.players)?round.players:[];
      const finishers=players.filter(p=>p.finished===true).length;
      const nonFinishers=Math.max(0,expected.count-finishers);
      const isOpeningWarmup=!competitionStarted && expected.count>0 && nonFinishers/expected.count>=cutoff;
      const kind=round.isOnPodium?"podium":expected.count===0?"needs_expected_participants":isOpeningWarmup?"warmup":"scoring";
      if(kind==="scoring")competitionStarted=true;
      const active=kind==="scoring"?players.filter(progress):[];
      // Position is inferred from recorded finish time, never awarded points.
      // Equal times remain tied rather than arbitrarily breaking the tie.
      const timed=active.filter(p=>p.finished===true&&Number.isFinite(Number(p.bestTime))&&Number(p.bestTime)>0)
        .sort((a,b)=>Number(a.bestTime)-Number(b.bestTime));
      const placements=new Map();
      for(const p of timed){
        const time=Number(p.bestTime);
        const position=1+timed.filter(q=>Number(q.bestTime)<time).length;
        placements.set(p,{position,tied:timed.some(q=>q!==p&&Number(q.bestTime)===time)});
      }
      for(const p of active){
        const name=String(p.name??"").trim();if(!name)continue;activity.add(name);
        const s=summary.get(name)??{name,team:p.team??null,roundsParticipated:0,finishes:0,dnfs:0,pointsAwarded:0,respawns:0};
        s.roundsParticipated++;s.finishes+=p.finished===true?1:0;s.dnfs+=p.dnf===true?1:0;s.pointsAwarded+=num(p.roundPoints);s.respawns+=num(p.nbRespawns);summary.set(name,s);
      }
      return {roundIndex,kind,finishers,nonFinishers,expectedParticipants:expected.count,endTime:round.endTime??null,
        players:active.map(p=>({name:p.name,team:p.team??null,finished:!!p.finished,dnf:!!p.dnf,finishTimeMs:p.finished===true&&Number(p.bestTime)>0?Number(p.bestTime):null,accountId:p.accountId??null,login:p.login??null,finishPosition:Number.isSafeInteger(p.finishPosition)&&p.finishPosition>0?p.finishPosition:(placements.get(p)?.position??null),finishPositionTied:placements.get(p)?.tied??false,roundPoints:num(p.roundPoints),roundPointsRecorded:p.roundPoints!=null&&Number.isFinite(Number(p.roundPoints)),cumulativePoints:num(p.points),cumulativePointsRecorded:p.points!=null&&Number.isFinite(Number(p.points)),checkpointTimes:p.cpTimes??[],checkpointSpeeds:speeds(p),respawns:num(p.nbRespawns),respawnTimes:p.respawnTimes??[]}))};
    });
    const warnings=[];
    if(expected.count===0)warnings.push("expected_participants_unknown");
    if(!rounds.some(r=>r.kind==="scoring"))warnings.push("no_scoring_rounds");
    if(podiums.length!==1)warnings.push("unexpected_podium_count");
    if(expected.source==="inferred_max_finishers")warnings.push("expected_participants_inferred");
    return {mapIndex,uid:map.uid??null,name:map.name??null,expectedParticipants:expected.count,expectedParticipantsSource:expected.source,rawRoundCount:rounds.length,
      scoringRoundCount:rounds.filter(r=>r.kind==="scoring").length,warmupRoundCount:rounds.filter(r=>r.kind==="warmup").length,podiumCount:podiums.length,rounds,
      participants:[...summary.values()],spectators:[...identities].filter(([name])=>!activity.has(name)).map(([,identity])=>identity),
      finalPodium:(podium?.players??[]).map(p=>({...identities.get(p.name),points:p.points??null})),finalTeamScores:podium?.teamScores??null,warnings};
  });
  return {format:"zenith.match-export.v2",sourceName:input.name??null,createdTs:input.createdTs??null,gameMode:config.mode??input.gameMode??null,maps,warnings:maps.flatMap(m=>m.warnings.map(code=>({mapIndex:m.mapIndex,code})))};
}
