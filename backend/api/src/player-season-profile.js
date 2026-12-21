// Public, read-only seasonal summary. Never joins or returns placement evidence,
// applicant data, private account identifiers, or staff audit reasons.
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
export async function readPlayerSeasonProfile(db,{leagueId,actorDiscordId,seasonId=null,tmidNumber=null},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||typeof actorDiscordId!=='string'||!/^\d{17,20}$/.test(actorDiscordId)||seasonId!==null&&!key(seasonId)||tmidNumber!==null&&!positive(tmidNumber)||!positive(now))fail('invalid_player_profile_scope');
 // Actor membership and target selection are evaluated in the same statement.
 // With no TMID the only possible target is the authenticated Discord actor.
 const rows=(await db.prepare(`SELECT z.season_id,z.status AS season_status,p.tmid_number,p.tm_name,
 seed.rating AS opening_rating,seed.salary_half_units AS opening_salary,seed.recorded_at AS opening_at,
 h.salary_half_units,h.effective_at AS salary_at,
 r.rating,r.scrims_played,r.provisional,r.effective_at AS rating_at,
 EXISTS(SELECT 1 FROM stale_season_ffa_rating hold WHERE hold.league_id=z.league_id AND hold.season_id=z.season_id) AS rating_stale
 FROM seasons z JOIN player_records p ON p.league_id=z.league_id AND p.membership_status='active'
 LEFT JOIN season_rating_seeds seed ON seed.league_id=z.league_id AND seed.season_id=z.season_id AND seed.tmid_number=p.tmid_number AND seed.recorded_at<=?
 LEFT JOIN player_salary_history h ON h.league_id=z.league_id AND h.season_id=z.season_id AND h.tmid_number=p.tmid_number AND h.revision=(
 SELECT MAX(x.revision) FROM player_salary_history x WHERE x.league_id=z.league_id AND x.season_id=z.season_id AND x.tmid_number=p.tmid_number AND x.effective_at<=?)
 LEFT JOIN current_season_ffa_rating r ON r.league_id=z.league_id AND r.season_id=z.season_id AND r.tmid_number=p.tmid_number AND r.effective_at<=?
 WHERE z.league_id=? AND ((? IS NULL AND z.status='active') OR (z.season_id=? AND z.status IN('registration','active','closed','archived')))
 AND ((? IS NULL AND p.discord_user_id=?) OR p.tmid_number=?)
 AND EXISTS(SELECT 1 FROM player_records actor WHERE actor.league_id=z.league_id AND actor.discord_user_id=? AND actor.membership_status='active')
 LIMIT 2`).bind(now,now,now,leagueId,seasonId,seasonId,tmidNumber,actorDiscordId,tmidNumber,actorDiscordId).all()).results??[];
 if(rows.length!==1)fail('player_profile_unavailable');
 const r=rows[0],held=Number(r.rating_stale)===1,available=!held&&r.rating!==null;
 return {schema:'zenith.player-season-profile.v1',seasonId:r.season_id,seasonStatus:r.season_status,tmidNumber:r.tmid_number,displayName:String(r.tm_name),asOf:now,
 opening:r.opening_rating===null?null:{rating:r.opening_rating,salary:r.opening_salary/2,recordedAt:r.opening_at},
 salary:r.salary_half_units===null?null:{value:r.salary_half_units/2,effectiveAt:r.salary_at},
 scrimRating:{status:held?'stale_history':available?'initialized':'uninitialized',entry:available?{rating:r.rating,scrimsPlayed:r.scrims_played,provisional:Number(r.provisional)===1,effectiveAt:r.rating_at}:null},
 matchRating:{status:'not_commissioned'},seasonFinalization:{status:'not_commissioned'}};
}
export function formatDiscordSeasonProfile(p){
 const e=p.scrimRating.entry;
 return '\nSeason: **'+p.seasonId+'**\nOpening Elo: '+(p.opening?String(p.opening.rating):'Unassigned')+
 '\nPublished salary: '+(p.salary?String(p.salary.value):'Unassigned')+
 '\nScrim Elo: '+(e?e.rating+(e.provisional?' (provisional)':'')+' · '+e.scrimsPlayed+' rated scrims':p.scrimRating.status==='stale_history'?'Under review':'Unassigned')+
 '\nMatch Elo / closing placement: Not commissioned';
}
export async function handlePlayerSeasonProfile(db,url,leagueId,actorDiscordId){
 const error=(code,status)=>Response.json({error:code},{status,headers:{'Cache-Control':'no-store'}});
 if([...url.searchParams.keys()].some(k=>!['seasonId','tmid'].includes(k)||url.searchParams.getAll(k).length!==1))return error('invalid_player_profile_scope',400);
 const target=url.searchParams.get('tmid');
 if(target!==null&&!/^[1-9]\d{0,15}$/.test(target))return error('invalid_player_profile_scope',400);
 try{
  return Response.json(await readPlayerSeasonProfile(db,{leagueId,actorDiscordId,seasonId:url.searchParams.get('seasonId'),tmidNumber:target===null?null:Number(target)}),{headers:{'Cache-Control':'no-store'}});
 }catch(e){
  if(e.message==='invalid_player_profile_scope')return error(e.message,400);
  if(e.message==='player_profile_unavailable')return error(e.message,404);
  return error('player_profile_temporarily_unavailable',503);
 }
}
