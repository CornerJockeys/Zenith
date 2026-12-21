import {previewMatchElo} from "../backend/api/src/season-match-rating-preview.js";
import test from "node:test";
import assert from "node:assert/strict";
import {deriveCompetitionStatistics,calculateCompetitionStatistics} from "../backend/api/src/competition-statistics.js";
import {parseMatchExport} from "../backend/api/src/match-export-parser.js";
function fixture({id=1,home="h",away="a",division="ML",stage="regular",roundKey="week-1",replacement=false}={}){
 const ids=[replacement?7:1,2,3,4,5,6];
 const roster=ids.map((n,i)=>({tmidNumber:n,name:"P"+n,login:"account-"+n,franchiseKey:i<3?home:away,division,slotKey:["A","B","C"][i%3]}));
 const p=(i,fields={})=>({name:roster[i].name,login:roster[i].login,team:i<3?1:2,finished:true,dnf:false,roundPoints:4,nbRespawns:0,bestTime:12345,cpTimes:[0,14567],...fields});
 const active=[p(0),p(1,{roundPoints:2,nbRespawns:1}),p(3,{roundPoints:1}),p(4,{roundPoints:0})];
 // Full roster on podium; two spare players have no racing activity.
 const raw={maps:[{uid:"school",rounds:[{players:active},{players:[p(0),p(2),p(3),p(4)]},{isOnPodium:true,players:roster.map((_,i)=>p(i)),teamScores:[0,7,3]}]},{uid:"school",rounds:[{players:structuredClone(active)},{isOnPodium:true,players:roster.map((_,i)=>p(i)),teamScores:[0,7,3]}]}]};
 const parsed=parseMatchExport(raw,{expectedParticipants:4});
 const event={eventId:id,matchId:"m"+id,sourceId:"p"+id,leagueId:"Zenith",sourceKind:"publication",source:{method:"normal",verifierStatus:"pass"},issues:[],scope:{origin:"at_source",seasonId:"s",fixtureDivision:division,stage,roundKey,homeTeamKey:home,awayTeamKey:away},snapshot:{match:{format:"2v2",skillDivision:division,homeTeamKey:home,awayTeamKey:away},rules:{expectedParticipants:4,mapCount:2},players:roster,resolution:{competitionContext:{policyRevision:1,rosterRevision:1}}},result:{parserVersion:parsed.format,sourceRawSha256:"a".repeat(64),maps:parsed.maps.map((m,i)=>({mapIndex:i,uid:m.uid,finalPodium:m.finalPodium,rounds:m.rounds.filter(r=>r.kind==="scoring")}))}};
 return {raw,event,refresh(){const parsed=parseMatchExport(raw,{expectedParticipants:4});event.result.maps=parsed.maps.map((m,i)=>({mapIndex:i,uid:m.uid,finalPodium:m.finalPodium,rounds:m.rounds.filter(r=>r.kind==="scoring")}));}};
}
const aggregate=(inputs,extra={})=>calculateCompetitionStatistics({leagueId:"Zenith",seasonId:"s",division:"ML",stage:"regular",inputs,coverageComplete:true,...extra});
test("count observed scoring appearances by player and repeated map occurrence, not roster or podium",()=>{
 const {raw,event}=fixture(),facts=deriveCompetitionStatistics(event,raw);
 assert.equal(facts.status,"reported");assert.equal(facts.rows.length,12);
 assert.equal(facts.mapsCounted,2);assert.equal(facts.roundsCounted,3);
 const stats=aggregate([facts]),p=stats.players.find(r=>r.key===1),team=stats.teams.find(r=>r.key==="h");
 assert.equal(stats.validatedPerformance,false);assert.equal(stats.sourceCoverageComplete,true);
 assert.equal(p.matchesObserved,1);assert.equal(p.mapOccurrencesObserved,2);assert.equal(p.scoringRoundsObserved,3);assert.equal(p.reportedPoints,12);
 assert.equal(team.scoringRoundsObserved,3);assert.equal(team.playerRoundAppearances,6);
 assert.equal(stats.players.some(r=>r.key===6),false);
 assert.equal(stats.players.find(r=>r.key===3).scoringRoundsObserved,1);
 assert.equal(stats.playerMaps.find(r=>r.key[0]===1).mapOccurrencesObserved,2);
 assert.ok(stats.unavailableMetrics.includes("currentRunFinishTime"));
});
test("missing raw points/respawns and terminal flags remain null, explicit zero remains observed",()=>{
 const f=fixture();const row=f.raw.maps[0].rounds[0].players[0];
 // retain participation through checkpoints even when finish is not recorded.
 delete row.finished;delete row.dnf;delete row.roundPoints;delete row.nbRespawns;f.refresh();
 const facts=deriveCompetitionStatistics(f.event,f.raw);
 assert.equal(facts.status,"reported");
 const unknown=facts.rows.find(r=>r.mapIndex===0&&r.roundIndex===0&&r.tmidNumber===1);
 assert.equal(unknown.reportedPoints,null);assert.equal(unknown.reportedRespawns,null);assert.equal(unknown.reportedFinished,null);assert.equal(unknown.reportedDnf,null);
 const p=aggregate([facts]).players.find(r=>r.key===1);
 assert.equal(p.coverage.points.known,2);assert.equal(p.coverage.points.complete,false);assert.equal(p.reportedPointsPerAppearance,4);
 assert.equal(p.coverage.finish.known,2);assert.equal(p.reportedFinishFraction,1);
 const zero=facts.rows.find(r=>r.tmidNumber===5);assert.equal(zero.reportedPoints,0);assert.equal(zero.reportedRespawns,0);
});
test("invalid map, duplicate identity, raw mismatch and observation-only evidence cannot silently count",()=>{
 const f=fixture();f.event.result.maps[0].rounds[0].players[0].roundPoints=999;
 const partial=deriveCompetitionStatistics(f.event,f.raw);
 assert.equal(partial.status,"partial");assert.equal(partial.mapsCounted,1);assert.equal(partial.rows.length,4);
 assert.ok(partial.issues.includes("statistics_raw_metric_mismatch"));assert.equal(aggregate([partial]).sourceCoverageComplete,false);
 const g=fixture();g.event.result.maps[0].rounds[0].players[1]=g.event.result.maps[0].rounds[0].players[0];
 assert.equal(deriveCompetitionStatistics(g.event,g.raw).status,"partial");
 const h=fixture();h.event.result.parserVersion="zenith.recorder-journal.observations.v3";
 assert.equal(deriveCompetitionStatistics(h.event,h.raw).status,"unresolved");
 const j=fixture();delete j.event.result.sourceRawSha256;assert.equal(deriveCompetitionStatistics(j.event,j.raw).status,"unresolved");
});
test("slot replacement never inherits performance; team history and player franchise history remain separate",()=>{
 const a=fixture(),b=fixture({id:2,replacement:true}),c=fixture({id:3,home:"new-home",roundKey:"week-2"}),other=fixture({id:4,division:"CL"}),playoffs=fixture({id:5,stage:"playoffs"});
 const facts=[a,b,c,other,playoffs].map(x=>deriveCompetitionStatistics(x.event,x.raw));
 const ncp=deriveCompetitionStatistics({...a.event,eventId:6,matchId:"m6",sourceKind:"ncp"});
 assert.equal(ncp.status,"not_applicable");
 const stats=aggregate([...facts,ncp]);
 assert.equal(stats.eventsCounted,3);assert.equal(stats.ncpExcluded,1);
 assert.equal(stats.players.find(r=>r.key===7).matchesObserved,1);
 assert.equal(stats.players.find(r=>r.key===1).matchesObserved,2);
 assert.equal(stats.playerFranchises.filter(r=>r.key[0]===1).length,2);
 assert.equal(stats.teams.find(r=>r.key==="h").matchesObserved,2);
 assert.equal(aggregate([...facts,ncp],{roundKey:"week-2"}).eventsCounted,1);
 const duplicate=aggregate([facts[0],facts[0],facts[1]]);assert.equal(duplicate.eventsCounted,1);assert.equal(duplicate.sourceCoverageComplete,false);
 assert.equal(aggregate([facts[0]],{coverageComplete:false}).sourceCoverageComplete,false);
});

test("season match rating preview consumes real derived statistics without awarding credit",()=>{
 const f=fixture(),facts=deriveCompetitionStatistics(f.event,f.raw);
 const policy={method:"opponent_pairwise_reported_points_v1",kBase:20,kBonus:40,kDecay:.1,denominator:400,provisionalMatches:10};
 const states=[1,2,3,4,5].map(tmidNumber=>({tmidNumber,rating:1000,matchesPlayed:0}));
 const result=previewMatchElo(policy,states,facts);
 assert.deepEqual(result.observation.participants,[1,2,3,4,5]);
 assert.equal(result.updates.find(r=>r.tmidNumber===3).comparisons,2);
 assert.ok(result.updates.every(r=>r.newMatchesPlayed===1));
 assert.equal(result.officialRatingChanged,false);
 assert.equal(result.competitiveCreditAllowed,false);
 delete f.raw.maps[0].rounds[0].players[0].roundPoints;f.refresh();
 assert.throws(()=>previewMatchElo(policy,states,deriveCompetitionStatistics(f.event,f.raw)),/round_unconfirmed/);
});
