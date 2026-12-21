// Offline operator calibration aid. Reuse the production preview, not a second
// salary formula. No provider requests, database access, approvals or seeds.
import {readFile,stat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {normalizeInitialPlacementPolicy,previewInitialPlacement} from '../backend/api/src/season-placement.js';

const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const valid=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const label=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(x);
const fail=()=>{throw Error('invalid_calibration_packet')};

export function auditPlacementCalibration(packet){
 if(!exact(packet,['schema','sampleKind','asOf','policy','samples'])
  ||packet.schema!=='zenith.s1.placement-calibration-input.v1'
  ||!['synthetic','staff_reviewed'].includes(packet.sampleKind)
  ||!valid(packet.asOf,1,Number.MAX_SAFE_INTEGER)
  ||!Array.isArray(packet.samples)||packet.samples.length<1||packet.samples.length>250)fail();
 const policy=normalizeInitialPlacementPolicy(packet.policy);
 const labels=new Set(),accounts=new Set(),rows=[],findings={};
 let compared=0,within=0,below=0,above=0,review=0,totalDistance=0;
 for(const sample of packet.samples){
  if(!exact(sample,['sampleId','expectedRatingBand','evidence'])||!label(sample.sampleId)
   ||labels.has(sample.sampleId)||!exact(sample.expectedRatingBand,['min','max'])
   ||!valid(sample.expectedRatingBand.min,0,2000)||!valid(sample.expectedRatingBand.max,sample.expectedRatingBand.min,2000))fail();
  const account=sample.evidence?.accountId?.toLowerCase?.();
  if(typeof account!=='string'||accounts.has(account))fail();
  labels.add(sample.sampleId);accounts.add(account);
  // Invalid/out-of-window records stop the report rather than being silently
  // excluded. Valid but incomplete records remain explicit review cases.
  const result=previewInitialPlacement(policy,sample.evidence,{asOf:packet.asOf});
  const band=sample.expectedRatingBand;
  if(!result.candidate){
   review++;
   for(const f of result.findings)findings[f]=(findings[f]??0)+1;
   rows.push({sampleId:sample.sampleId,expectedRatingBand:band,status:'review_required',findings:result.findings});
   continue;
  }
  const {rating,salary}=result.candidate;
  compared++;
  const distance=rating<band.min?rating-band.min:rating>band.max?rating-band.max:0;
  const status=distance<0?'below_band':distance>0?'above_band':'within_band';
  if(distance<0)below++;else if(distance>0)above++;else within++;
  totalDistance+=Math.abs(distance);
  rows.push({sampleId:sample.sampleId,expectedRatingBand:band,status,candidateRating:rating,candidateSalary:salary,
   distanceOutsideBand:distance,trophyRating:result.components.trophyRating,cotdRating:result.components.cotdRating,sampleCount:result.evidence.sampleCount});
 }
 return {schema:'zenith.s1.placement-calibration-report.v1',asOf:packet.asOf,sampleKind:packet.sampleKind,
  calibrationApproved:false,automaticAssignmentAllowed:false,competitiveCreditAllowed:false,
  summary:{sampleCount:rows.length,compared,reviewRequired:review,withinBand:within,belowBand:below,aboveBand:above,
   meanAbsoluteDistanceOutsideBand:compared?Math.round(totalDistance/compared*100)/100:null,reviewFindings:findings},
  samples:rows};
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length!==1)throw Error('usage');
 if((await stat(args[0])).size>8_000_000)fail();
 const result=auditPlacementCalibration(JSON.parse(await readFile(args[0],'utf8')));
 console.log(JSON.stringify(result,null,2));
 // Exit 2 indicates a visible discrepancy or missing evidence; exit 0 never
 // means a policy is approved or the sample independently representative.
 if(result.summary.reviewRequired||result.summary.belowBand||result.summary.aboveBand)process.exitCode=2;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 main().catch(()=>{console.error('Calibration audit failed: invalid packet or unreadable input. Usage: node scripts/audit-s1-placement-calibration.mjs <private JSON packet>. No changes made.');process.exitCode=1;});
