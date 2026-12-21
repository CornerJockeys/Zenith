import {readVerifiedSeasonClosingRecord,seasonArchiveHash} from './season-closing-record.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const args=a=>[a.leagueId,a.seasonId];
const link=(db,a)=>db.prepare('SELECT * FROM season_rating_carry_forward_links WHERE league_id=? AND season_id=?').bind(...args(a)).first();
const seed=(db,a)=>db.prepare('SELECT * FROM season_rating_seeds WHERE league_id=? AND season_id=? AND tmid_number=?').bind(...args(a),a.tmidNumber).first();
async function admin(db,a,now,player=false){
 if(![a?.leagueId,a?.seasonId].every(key)||!int(now,1)||player&&!int(a.tmidNumber,1))fail('invalid_season_carry_forward_input');
 if(!int(a.actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number WHERE a.league_id=? AND a.tmid_number=? AND a.status='active' AND p.membership_status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail('league_admin_required');
}
function reason(input){
 if(input?.confirm!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>500||!sha(input.expectedSettlementSha256))fail('invalid_season_carry_forward_input');
 return input.reason.trim();
}
async function context(db,a,sourceSeasonId,now){
 if(!key(sourceSeasonId)||sourceSeasonId===a.seasonId)fail('invalid_season_carry_forward_input');
 const closing=await readVerifiedSeasonClosingRecord(db,{leagueId:a.leagueId,seasonId:sourceSeasonId,revision:1});
 const target=await db.prepare(`SELECT s.status,s.starts_at,s.ends_at,p.revision,p.recorded_at,
 EXISTS(SELECT 1 FROM season_rating_carry_forward_links l WHERE l.league_id=s.league_id AND l.source_season_id=? AND l.season_id<>s.season_id) AS used,
 EXISTS(SELECT 1 FROM seasons z WHERE z.league_id=s.league_id AND z.season_id<>s.season_id AND z.status IN('closed','archived') AND z.ends_at>? AND z.ends_at<=s.starts_at) AS intervening
 FROM seasons s JOIN season_rating_opening_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=1
 WHERE s.league_id=? AND s.season_id=?`).bind(sourceSeasonId,closing.row.cutoff_at,...args(a)).first();
 if(!target||!['planned','registration','active'].includes(target.status)||!int(target.starts_at,closing.row.cutoff_at)||target.ends_at!==null&&(!int(target.ends_at,target.starts_at+1)||target.ends_at<=now)||target.recorded_at>now||closing.row.finalized_at>now||target.used||target.intervening)fail('season_carry_forward_context_changed');
 return {closing,target};
}
function linkPreview(a,source,c){
 return {schema:'zenith.season-carry-forward-link-preview.v1',leagueId:a.leagueId,seasonId:a.seasonId,sourceSeasonId:source,sourceRevision:1,settlementSha256:c.closing.row.settlement_sha256,sourceCutoffAt:c.closing.row.cutoff_at,targetStartsAt:c.target.starts_at,players:c.closing.settlement.rows.length,competitiveCreditAllowed:false};
}
export async function previewSeasonCarryForwardLink(db,a,{now=clock()}={}){
 await admin(db,a,now);
 const c=await context(db,a,a.sourceSeasonId,now),old=await link(db,a);
 if(old&&(old.source_season_id!==a.sourceSeasonId||old.settlement_sha256!==c.closing.row.settlement_sha256||old.target_starts_at!==c.target.starts_at))fail('season_carry_forward_link_conflict');
 return {...linkPreview(a,a.sourceSeasonId,c),status:old?'linked':'candidate'};
}
// Internal staged admin function. The source closure insert lock remains in
// place; no HTTP/Discord route or automatic seed writer is commissioned.
export async function recordSeasonCarryForwardLink(db,a,{now=clock()}={}){
 await admin(db,a,now);const note=reason(a.input),c=await context(db,a,a.sourceSeasonId,now),p=linkPreview(a,a.sourceSeasonId,c);
 if(p.settlementSha256!==a.input.expectedSettlementSha256||p.targetStartsAt!==a.input.expectedTargetStartsAt)fail('season_carry_forward_link_conflict');
 const exact=r=>{if(!r||r.source_season_id!==a.sourceSeasonId||r.source_revision!==1||r.settlement_sha256!==p.settlementSha256||r.target_starts_at!==p.targetStartsAt||r.actor_tmid_number!==a.actorTmidNumber||r.reason!==note)fail('season_carry_forward_link_conflict');return {...p,status:'linked',recordedAt:r.recorded_at};};
 const old=await link(db,a);if(old)return exact(old);
 try{await db.prepare('INSERT INTO season_rating_carry_forward_links(league_id,season_id,source_season_id,source_revision,settlement_sha256,target_starts_at,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,1,?,?,?,?,?)').bind(...args(a),a.sourceSeasonId,p.settlementSha256,p.targetStartsAt,a.actorTmidNumber,note,now).run();}
 catch(e){const concurrent=await link(db,a);if(concurrent)return exact(concurrent);throw e;}
 return exact(await link(db,a));
}
async function candidate(db,a,now){
 const l=await link(db,a);if(!l)fail('season_carry_forward_link_required');
 const c=await context(db,a,l.source_season_id,now);
 if(l.source_revision!==1||l.settlement_sha256!==c.closing.row.settlement_sha256||l.target_starts_at!==c.target.starts_at||l.recorded_at>now||!['registration','active'].includes(c.target.status))fail('season_carry_forward_context_changed');
 const player=await db.prepare(`SELECT 1 AS ok FROM player_records p JOIN season_registrations r ON r.league_id=p.league_id AND r.tmid_number=p.tmid_number
 WHERE p.league_id=? AND p.tmid_number=? AND p.membership_status='active' AND r.season_id=? AND r.status='active'`).bind(a.leagueId,a.tmidNumber,a.seasonId).first();
 if(!player)fail('season_carry_forward_registration_required');
 const r=c.closing.settlement.rows.find(r=>r.tmidNumber===a.tmidNumber);
 if(!r||r.status!=='candidate')fail('season_carry_forward_player_review_required');
 const rating=r.closingRating,salaryHalfUnits=r.closingSalaryHalfUnits;
 if(!int(rating,0,2000)||rating%5||salaryHalfUnits!==rating/5||r.rollover?.openingRating!==rating||r.rollover?.openingSalaryHalfUnits!==salaryHalfUnits||r.rollover?.scrimsPlayed!==0||r.rollover?.matchesPlayed!==0)fail('season_carry_forward_context_changed');
 const evidence={source:'season_closing_carry_forward',sourceSeasonId:l.source_season_id,sourceRevision:1,settlementSha256:l.settlement_sha256,cutoffAt:c.closing.row.cutoff_at,tmidNumber:a.tmidNumber};
 const preview={schema:'zenith.season-carry-forward-preview.v1',leagueId:a.leagueId,seasonId:a.seasonId,tmidNumber:a.tmidNumber,asOf:now,status:'candidate',policyRevision:1,source:evidence,candidate:{rating,salary:salaryHalfUnits/2,salaryHalfUnits,scrimRating:rating,matchRating:rating,scrimsPlayed:0,matchesPlayed:0,provisional:true},competitiveCreditAllowed:false};
 const evidenceJson=JSON.stringify(evidence);
 return {preview,evidenceJson,evidenceSha256:await seasonArchiveHash(evidenceJson)};
}
function publicSeed(r){return {status:'seeded',rating:r.rating,salary:r.salary_half_units/2,salaryHalfUnits:r.salary_half_units,scrimsPlayed:r.scrims_played,matchesPlayed:r.matches_played,provisional:true,evidenceSha256:r.evidence_sha256,recordedAt:r.recorded_at,preview:JSON.parse(r.preview_json),competitiveCreditAllowed:false};}
export async function previewSeasonCarryForwardSeed(db,a,{now=clock()}={}){
 await admin(db,a,now,true);
 const old=await seed(db,a);
 if(old)return {status:'already_seeded',entry:publicSeed(old)};
 const c=await candidate(db,a,now);
 // Existing target salary/other newer-season history must be reviewed, not
 // replaced; the SQL guard repeats these checks at mutation time.
 const conflict=await db.prepare(`SELECT 1 AS conflict FROM player_salary_history WHERE league_id=? AND tmid_number=? AND (season_id=? OR (season_id<>? AND effective_at>=?))
 UNION ALL SELECT 1 FROM scrim_elo_ledger WHERE league_id=? AND tmid_number=? AND season_id=?
 UNION ALL SELECT 1 FROM season_rating_seeds WHERE league_id=? AND tmid_number=? AND season_id<>? AND recorded_at>=? LIMIT 1`).bind(a.leagueId,a.tmidNumber,a.seasonId,c.preview.source.sourceSeasonId,c.preview.source.cutoffAt,a.leagueId,a.tmidNumber,a.seasonId,a.leagueId,a.tmidNumber,c.preview.source.sourceSeasonId,c.preview.source.cutoffAt).first();
 if(conflict)fail('season_carry_forward_context_changed');
 return {...c.preview,evidenceSha256:c.evidenceSha256};
}
export async function recordSeasonCarryForwardSeed(db,a,{now=clock()}={}){
 await admin(db,a,now,true);const note=reason(a.input);
 if(!int(a.input.expectedRating,0,2000)||a.input.expectedRating%5||!sha(a.input.expectedEvidenceSha256))fail('invalid_season_carry_forward_input');
 const c=await candidate(db,a,now),p=c.preview;
 if(c.evidenceSha256!==a.input.expectedEvidenceSha256||p.source.settlementSha256!==a.input.expectedSettlementSha256||p.candidate.rating!==a.input.expectedRating)fail('season_carry_forward_seed_conflict');
 const exact=r=>{
  if(!r||r.policy_revision!==1||r.rating!==p.candidate.rating||r.salary_half_units!==p.candidate.salaryHalfUnits||r.evidence_sha256!==c.evidenceSha256||r.evidence_json!==c.evidenceJson||r.actor_tmid_number!==a.actorTmidNumber||r.reason!==note)fail('season_carry_forward_seed_conflict');
  return publicSeed(r);
 };
 const old=await seed(db,a);if(old)return exact(old);
 try{await db.prepare('INSERT INTO season_rating_seeds(league_id,season_id,tmid_number,policy_revision,rating,salary_half_units,evidence_json,evidence_sha256,preview_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,1,?,?,?,?,?,?,?,?)').bind(...args(a),a.tmidNumber,p.candidate.rating,p.candidate.salaryHalfUnits,c.evidenceJson,c.evidenceSha256,JSON.stringify(p),a.actorTmidNumber,note,now).run();}
 catch(e){const concurrent=await seed(db,a);if(concurrent)return exact(concurrent);throw e;}
 return exact(await seed(db,a));
}
