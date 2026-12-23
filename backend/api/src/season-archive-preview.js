import {previewSeasonSettlement} from './season-settlement.js';
const encode=new TextEncoder();
const sha=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
// Only fixed columns of numeric rating data and constant labels. No free-text
// content, account IDs, applicant answers, receipts, tokens, or source objects.
const csv=(columns,rows)=>[columns.join(','),...rows.map(r=>r.map(v=>{
 if(typeof v==='number'&&(Number.isSafeInteger(v)||Number.isFinite(v)&&Number.isSafeInteger(v*2)))return String(v);
 if(typeof v==='string'&&/^[a-z_]+$/.test(v))return v;
 throw Error('unsafe_season_archive_cell');
 }).join(','))].join('\r\n')+'\r\n';
// No finalized record exists yet. Generate a deterministic draft bundle from
// the same settlement calculation, NEVER publish this as a finalized dataset.
export async function buildSeasonRatingArchivePreview(input){
 const p=previewSeasonSettlement(input);
 if(p.status!=='calculated')throw Error('season_archive_unresolved');
 const files={
  'player_salaries.csv':csv(['tmid_number','opening_salary','closing_salary','opening_salary_half_units','closing_salary_half_units','settlement_method'],p.rows.map(r=>[
   r.tmidNumber,r.openingRating/10,r.closingSalaryHalfUnits/2,r.openingRating/5,r.closingSalaryHalfUnits,r.reason
  ])),
  'player_elo.csv':csv(['tmid_number','opening_elo','scrim_elo','scrims_played','match_elo','matches_played','closing_elo'],p.rows.map(r=>[
   r.tmidNumber,r.openingRating,r.scrimRating,r.scrimsPlayed,r.matchRating,r.matchesPlayed,r.closingRating
  ]))
 };
 const entries=await Promise.all(Object.entries(files).map(async ([name,text])=>({name,rows:p.rows.length,bytes:encode.encode(text).length,sha256:await sha(text)})));
 const manifest={schema:'zenith.season-rating-archive-preview.v1',leagueId:p.leagueId,seasonId:p.seasonId,cutoffAt:p.cutoffAt,policy:p.policy,status:'draft_unapproved',publicationAllowed:false,files:entries};
 files['manifest.json']=JSON.stringify(manifest,null,2)+'\n';
 return {manifest,files,publicationAllowed:false};
}
