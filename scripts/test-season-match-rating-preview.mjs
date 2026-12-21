import test from 'node:test';
import assert from 'node:assert/strict';
import {previewMatchElo,readOpeningMatchEloPreview} from '../backend/api/src/season-match-rating-preview.js';
const policy={method:'opponent_pairwise_reported_points_v1',kBase:20,kBonus:40,kDecay:.1,denominator:400,provisionalMatches:10};
const hash='a'.repeat(64);
const row=(id,roundIndex,points,mapIndex=0)=>({tmidNumber:id,franchiseKey:id<=2?'H':'A',mapIndex,mapUid:'map'+mapIndex,roundIndex,reportedPoints:points,reportedFinished:true,reportedDnf:false});
const stats=(rounds=[[10,6,4,3]])=>({schema:'zenith.competition-statistics-input.v1',status:'reported',quality:'legacy_reported_unvalidated',issues:[],sourceKind:'publication',sourceId:'p1',eventId:1,publicationMethod:'normal',verifierStatus:'pass',sourceRawSha256:hash,leagueId:'Zenith',seasonId:'s1',matchId:'m',division:'high',stage:'regular',homeTeamKey:'H',awayTeamKey:'A',mapsSeen:1,mapsCounted:1,roundsSeen:rounds.length,roundsCounted:rounds.length,rows:rounds.flatMap((r,i)=>r.map((p,j)=>row(j+1,i,p)))});
const states=(ratings=[1000,1000,1000,1000],matchesPlayed=0)=>ratings.map((rating,i)=>({tmidNumber:i+1,rating,matchesPlayed}));
test('match preview compares opponents only, normalizes repeated rounds to a single sample and never awards credit',()=>{
 const one=previewMatchElo(policy,states(),stats());
 const many=previewMatchElo(policy,states(),stats(Array.from({length:30},()=>[10,6,4,3])));
 assert.deepEqual(one.updates.map(x=>x.ratingDelta),[30,30,-30,-30]);
 assert.deepEqual(many.updates.map(x=>x.ratingDelta),one.updates.map(x=>x.ratingDelta));
 assert.ok(many.updates.every(x=>x.newMatchesPlayed===1&&x.comparisons===60));
 assert.equal(one.competitiveCreditAllowed,false);assert.equal(one.officialRatingChanged,false);
 const mixed=previewMatchElo(policy,states(),stats([[10,3,6,4]]));
 assert.deepEqual(mixed.updates.map(x=>x.ratingDelta),[30,-30,0,0]);
});
test('upsets count more, ties split, volatility decays, and bounds hold',()=>{
 const upset=previewMatchElo(policy,states([500,500,1500,1500]),stats());
 const expected=previewMatchElo(policy,states([1500,1500,500,500]),stats());
 assert.ok(upset.updates[0].ratingDelta>expected.updates[0].ratingDelta);
 assert.equal(previewMatchElo(policy,states(),stats([[4,4,4,4]])).updates[0].ratingDelta,0);
 const late=previewMatchElo(policy,states(undefined,60),stats());
 assert.ok(late.updates[0].ratingDelta<30);assert.equal(late.updates[0].provisional,false);
 const extremes=previewMatchElo(policy,states([2000,2000,0,0]),stats());
 assert.deepEqual(extremes.updates.map(x=>x.newRating),[2000,2000,0,0]);
});
test('only participating substitutes count once; incomplete, administrative, ambiguous and NCP inputs fail closed',()=>{
 const s=stats([[10,6,4,3],[10,6,4,3]]);
 s.rows[4].tmidNumber=5;
 const p=previewMatchElo(policy,[...states(),{tmidNumber:5,rating:1000,matchesPlayed:0}],s);
 assert.equal(p.updates.length,5);assert.equal(p.updates.find(x=>x.tmidNumber===5).comparisons,2);
 for(const bad of [{status:'partial'},{sourceKind:'ncp'},{publicationMethod:'administrative_push'},{verifierStatus:'review'},{issues:['hold']},{roundsCounted:0}]){
  assert.throws(()=>previewMatchElo(policy,states(),{...stats(),...bad}));
 }
 for(const patch of [{reportedPoints:null},{reportedDnf:true},{reportedFinished:false},{tmidNumber:2},{franchiseKey:'A'}]){
  const s=stats();Object.assign(s.rows[0],patch);assert.throws(()=>previewMatchElo(policy,states(),s));
 }
 assert.throws(()=>previewMatchElo(policy,states().slice(1),stats()));
 assert.throws(()=>previewMatchElo({...policy,kBase:NaN},states(),stats()));
});
test('canonical opening preview checks source twice, uses historical seed only, and rejects changed evidence',async()=>{
 const s=stats(),event={leagueId:'Zenith',eventId:1,matchId:'m',sourceKind:'publication',sourceId:'p1',issues:[],scope:{seasonId:'s1',scheduledStartAt:100},source:{resultSha256:hash},result:{sourceRawSha256:hash}};
 const a={leagueId:'Zenith',eventId:1,policy};
 const db=recorded_at=>({prepare:()=>({bind:(...args)=>({all:async()=>{assert.deepEqual(args,['Zenith','s1','[1,2,3,4]']);return {results:states().map(r=>({tmid_number:r.tmidNumber,rating:r.rating,recorded_at}))};}})})});
 const page=async()=>({statistics:[s]});
 const p=await readOpeningMatchEloPreview(db(99),null,a,{readEvent:async()=>event,readStatisticsPage:page});
 assert.equal(p.baseline,'season_opening_seed_only');assert.equal(p.sourceResultSha256,hash);
 await assert.rejects(readOpeningMatchEloPreview(db(100),null,a,{readEvent:async()=>event,readStatisticsPage:page}),/seed_missing/);
 let n=0;
 await assert.rejects(readOpeningMatchEloPreview(db(99),null,a,{readEvent:async()=>++n===1?event:{...event,issues:['held']},readStatisticsPage:page}),/source_changed/);
});
