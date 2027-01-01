import {createPool} from '../src/persistence/pool.js';
import {completeDevelopmentScrim} from '../src/persistence/complete-development-scrim.js';
import {TM_LEAGUE_CONFIG} from '../src/generated/league-config.generated.js';
const [id,confirm,...extra]=process.argv.slice(2);
if(process.env.ZENITH_COMPETITION_ENVIRONMENT!=='production'||process.env.SCRIM_PRODUCTION_PILOT_ENABLED!=='true'||
 !id||!/^[A-Za-z0-9._:-]{1,120}$/.test(id)||confirm!==undefined&&confirm!=='--confirm'||extra.length)
 throw Error('Usage: pilot:complete SCRIM_ID [--confirm] on the production pilot host');
const pool=createPool();
try{
 const r=await pool.query('SELECT s.queue_key,r.season_id FROM scrim_sessions s JOIN scrim_plan_reservations r ON r.scrim_id=s.id WHERE s.league_id=$1 AND s.id=$2',[TM_LEAGUE_CONFIG.league.id,id]);
 if(r.rowCount!==1||r.rows[0].queue_key!=='pilot'||r.rows[0].season_id!==process.env.SCRIM_RECORDING_SEASON_ID)throw Error();
 console.log(JSON.stringify(await completeDevelopmentScrim(pool,{leagueId:TM_LEAGUE_CONFIG.league.id,scrimId:id,confirm:confirm==='--confirm'})));
}catch{console.error('Pilot completion refused. Inspect the session and activation before retrying.');process.exitCode=1;}
finally{await pool.end();}
