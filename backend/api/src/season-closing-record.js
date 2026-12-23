import {previewSeasonSettlement} from './season-settlement.js';
import {buildSeasonRatingArchivePreview} from './season-archive-preview.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const encode=new TextEncoder();
export const seasonArchiveHash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof value==='string'?encode.encode(value):value)),b=>b.toString(16).padStart(2,'0')).join('');
const fail=x=>{throw Error(x)};
// A canonical draft for future staff approval. This is not a writer. The match
// source remains uncommissioned and the unconditional SQL insert lock stays in place.
export async function prepareSeasonClosingDraft(input){
 const p=previewSeasonSettlement(input);
 if(p.status!=='calculated'||p.rows.length>1000)fail('season_closing_draft_unavailable');
 const normalized={leagueId:p.leagueId,seasonId:p.seasonId,cutoffAt:p.cutoffAt,policy:p.policy,coverage:p.coverage,
 players:p.rows.map(r=>({tmidNumber:r.tmidNumber,openingRating:r.openingRating,scrims:{rating:r.scrimRating,samples:r.scrimsPlayed},matches:{rating:r.matchRating,samples:r.matchesPlayed}}))};
 const inputJson=JSON.stringify(normalized),settlementJson=JSON.stringify(previewSeasonSettlement(normalized));
 if(encode.encode(inputJson).length>500000||encode.encode(settlementJson).length>1000000)fail('season_closing_draft_too_large');
 return {inputJson,settlementJson,inputSha256:await seasonArchiveHash(inputJson),settlementSha256:await seasonArchiveHash(settlementJson),finalizationAvailable:false};
}
export async function readVerifiedSeasonClosingRecord(db,a){
 if(!key(a?.leagueId)||!key(a?.seasonId)||a?.revision!==1)fail('invalid_season_closing_scope');
 const row=await db.prepare(`SELECT c.*,s.status AS season_status,s.ends_at,
 COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=c.league_id),0) AS generation,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=c.league_id AND h.season_id=c.season_id) AS held,
 EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=c.league_id AND h.season_id=c.season_id) AS stale,
 EXISTS(SELECT 1 FROM season_closing_source_gaps g WHERE g.league_id=c.league_id AND g.season_id=c.season_id AND g.revision=c.revision) AS source_gaps
 FROM season_closing_records c JOIN seasons s ON s.league_id=c.league_id AND s.season_id=c.season_id
 WHERE c.league_id=? AND c.season_id=? AND c.revision=?`).bind(a.leagueId,a.seasonId,a.revision).first();
 if(!row)fail('season_closing_record_missing');
 if(!['closed','archived'].includes(row.season_status)||row.ends_at!==row.cutoff_at||row.source_generation!==row.generation||row.held||row.stale||row.source_gaps)fail('season_closing_context_changed');
 if(!int(row.finalized_at,row.cutoff_at)||!int(row.actor_tmid_number,1)||await seasonArchiveHash(row.input_json)!==row.input_sha256||await seasonArchiveHash(row.settlement_json)!==row.settlement_sha256)fail('season_closing_record_corrupt');
 const input=JSON.parse(row.input_json),draft=await prepareSeasonClosingDraft(input);
 if(input.leagueId!==a.leagueId||input.seasonId!==a.seasonId||input.cutoffAt!==row.cutoff_at||draft.inputJson!==row.input_json||draft.settlementJson!==row.settlement_json||draft.settlementSha256!==row.settlement_sha256)fail('season_closing_record_corrupt');
 return {row,input,settlement:JSON.parse(row.settlement_json)};
}
export async function readSeasonClosingArchive(db,a){
 const {row,input}=await readVerifiedSeasonClosingRecord(db,a);
 const b=await buildSeasonRatingArchivePreview(input);
 // Publish only a fixed, separately versioned rating subset, never pretend
 // that this is the complete seasonal match/scrim statistics archive yet.
 const manifest={schema:'zenith.season-rating-archive.v1',leagueId:a.leagueId,seasonId:a.seasonId,revision:a.revision,cutoffAt:row.cutoff_at,finalizedAt:row.finalized_at,settlementSha256:row.settlement_sha256,policy:b.manifest.policy,scope:'salary_and_elo_only',files:b.manifest.files};
 const files={...b.files,'manifest.json':JSON.stringify(manifest,null,2)+'\n'};
 return {manifest,files,manifestSha256:await seasonArchiveHash(files['manifest.json'])};
}
