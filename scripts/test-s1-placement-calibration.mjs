import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditPlacementCalibration} from './audit-s1-placement-calibration.mjs';
import {previewInitialPlacement} from '../backend/api/src/season-placement.js';
const asOf=1800000000;
const policy={method:'zenith_trophy_cotd_v1',cotdWeight:.6,minCotdSamples:2,cotdWindowDays:90,maxEvidenceAgeDays:7,maxSignalGap:1000,trophyCurve:[{points:0,rating:0},{points:10000,rating:1000},{points:1000000,rating:2000}],cotdCurve:[{division:1,rating:2000},{division:21,rating:1000},{division:100,rating:0}]};
const sample=(n,min=950,max=1050,extra={})=>({sampleId:'case-'+n,expectedRatingBand:{min,max},evidence:{source:'tmio_staff_reviewed',accountId:'11111111-2222-3333-4444-'+String(n).padStart(12,'0'),observedAt:asOf,trophyPoints:10000,cotdWindowComplete:true,cotdEntries:[{competitionId:'a',playedAt:asOf-100,division:20},{competitionId:'b',playedAt:asOf-200,division:22}],...extra}});
const packet=(samples)=>({schema:'zenith.s1.placement-calibration-input.v1',sampleKind:'synthetic',asOf,policy,samples});
test('reuses placement preview and counts in-band, over, under, and review cases separately',()=>{
 const samples=[sample(1),sample(2,1200,1300),sample(3,600,800),sample(4,950,1050,{cotdEntries:[]})];
 const r=auditPlacementCalibration(packet(samples));
 assert.deepEqual(r.summary,{sampleCount:4,compared:3,reviewRequired:1,withinBand:1,belowBand:1,aboveBand:1,meanAbsoluteDistanceOutsideBand:133.33,reviewFindings:{cotd_sample_insufficient:1}});
 const candidate=previewInitialPlacement(policy,samples[0].evidence,{asOf}).candidate;
 assert.equal(r.samples[0].candidateRating,candidate.rating);
 assert.equal(r.samples[0].candidateSalary,candidate.salary);
 assert.equal(r.samples[1].distanceOutsideBand,-200);assert.equal(r.samples[2].distanceOutsideBand,200);
 assert.equal(r.samples[3].status,'review_required');assert.ok(!('candidateRating' in r.samples[3]));
 assert.equal(r.calibrationApproved,false);assert.equal(r.automaticAssignmentAllowed,false);assert.equal(r.competitiveCreditAllowed,false);
});
test('insufficient, stale and unattested evidence remains visible, all-review distance is null',()=>{
 const r=auditPlacementCalibration(packet([sample(1,0,2000,{trophyPoints:null,cotdWindowComplete:false}),sample(2,0,2000,{observedAt:asOf-8*86400,cotdEntries:[]})]));
 assert.equal(r.summary.compared,0);assert.equal(r.summary.reviewRequired,2);assert.equal(r.summary.meanAbsoluteDistanceOutsideBand,null);
 assert.equal(r.summary.reviewFindings.trophy_points_missing,1);
 assert.equal(r.summary.reviewFindings.evidence_stale,1);
 assert.equal(r.summary.reviewFindings.cotd_window_not_attested,1);
});
test('invalid input, duplicate subjects, reversed bands and bad evidence cannot disappear into aggregate',()=>{
 for(const p of [packet([]),packet([sample(1),sample(1)]),packet([sample(1),{...sample(1),sampleId:'different'}]),packet([sample(1,1000,900)]),packet([sample(1,0,2001)]),packet([sample(1,0,2000,{cotdEntries:[{competitionId:'old',playedAt:asOf-91*86400,division:1}]})]),{...packet([sample(1)]),sampleKind:'approved'}])
  assert.throws(()=>auditPlacementCalibration(p));
});
test('report keeps synthetic label and omits raw evidence identifiers',()=>{
 const s=sample(1),r=auditPlacementCalibration(packet([s]));
 const serialized=JSON.stringify(r);assert.equal(r.sampleKind,'synthetic');
 assert.ok(!serialized.includes(s.evidence.accountId));assert.ok(!serialized.includes('competitionId'));assert.ok(!serialized.includes('trophyPoints'));
});
test('CLI is offline and distinguishes clean comparisons from review and malformed input',()=>{
 const dir=mkdtempSync(join(tmpdir(),'zenith-cal-test-'));
 try{
  const script=fileURLToPath(new URL('./audit-s1-placement-calibration.mjs',import.meta.url)),file=join(dir,'private.json');
  writeFileSync(file,JSON.stringify(packet([sample(1)])));
  const r=JSON.parse(execFileSync(process.execPath,[script,file],{encoding:'utf8'}));assert.equal(r.calibrationApproved,false);
  writeFileSync(file,JSON.stringify(packet([sample(1,1200,1300)])));
  const review=spawnSync(process.execPath,[script,file],{encoding:'utf8'});assert.equal(review.status,2);assert.equal(JSON.parse(review.stdout).summary.belowBand,1);
  writeFileSync(file,'invalid');const invalid=spawnSync(process.execPath,[script,file],{encoding:'utf8'});assert.equal(invalid.status,1);assert.equal(invalid.stdout,'');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
