// Internal read-only state for future integration; never treat zero samples
// as proof of no played matches or a complete historical stream.
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function readSeasonMatchRating(db,{leagueId,seasonId,tmidNumber}){
 if(!key(leagueId)||!key(seasonId)||!Number.isSafeInteger(tmidNumber)||tmidNumber<1)throw Error('invalid_season_match_rating_scope');
 // One statement binds state and correction visibility to the same snapshot.
 const row=await db.prepare(`SELECT c.*,
 EXISTS(SELECT 1 FROM stale_season_match_rating h WHERE h.league_id=? AND h.season_id=?) AS stale
 FROM (SELECT 1) q LEFT JOIN current_season_match_rating c
 ON c.league_id=? AND c.season_id=? AND c.tmid_number=?`).bind(leagueId,seasonId,leagueId,seasonId,tmidNumber).first();
 const status=row?.stale?'stale_history':row?.tmid_number==null?'uninitialized':row.matches_played===0?'opening_baseline_only':'staged_history';
 return {schema:'zenith.season-match-rating-state.v1',leagueId,seasonId,tmidNumber,status,
  entry:['opening_baseline_only','staged_history'].includes(status)?{rating:row.rating,matchesPlayed:row.matches_played,provisional:row.provisional===1,effectiveAt:row.effective_at}:null,
  coverageComplete:false,liveRatingApplicationAvailable:false};
}
