// Converts PROD recorder schema v1 to the same structured export consumed by
// the manual JSON parser. Does not fabricate podiums, rounds, results or finality.
export function adaptRecorderSession(session) {
  if(!session||session.schemaVersion!==1||!Array.isArray(session.maps)||!session.session)
    throw new TypeError("invalid_recorder_session");
  const warnings=[];
  const maps=session.maps.map((map,mapIndex)=>{
    if(!map?.uid||!Array.isArray(map.rounds))throw new TypeError("invalid_recorder_map");
    const rounds=map.rounds.map((round,roundIndex)=>{
      if(!round?.roundKey||!Array.isArray(round.players))throw new TypeError("invalid_recorder_round");
      if(round.integrity?.complete!==true)warnings.push({code:"recorder_round_incomplete",mapIndex,roundIndex});
      return {
        isOnPodium:false,roundKey:round.roundKey,endTime:round.finalizedAt??null,
        recorderIntegrity:round.integrity??null,
        recorderPointsLimit:round.pointsLimit??null,
        recorderPointsRepartition:round.pointsRepartition??null,
        players:round.players.map(p=>({
          name:p.name??p.login??p.accountId??"",
          login:p.login??null,accountId:p.accountId??null,team:p.teamNum??null,
          finished:p.finished===true,dnf:p.dnf===true,
          bestTime:p.finishTimeMs??null,finishPosition:p.finishPosition??null,
          roundPoints:p.roundPoints??null,points:p.totalPoints??null,
          cpTimes:p.cpTimesMs??[],nbRespawns:p.respawns?.count??0,
          respawnTimes:p.respawns?.timesMs??[],
          // Capture payload remains in source archive, not the compact parsed view.
        })),
      };
    });
    return {uid:map.uid,name:map.name??null,rounds};
  });
  return {name:session.session.sessionKey??null,createdTs:session.session.createdAt??null,
    gameMode:session.session.gameMode??null,room:{serverLogin:session.session.serverLogin??null,
      serverName:session.session.serverName??null},maps,warnings,
    recorder:{schemaVersion:1,source:session.source??null}};
}
