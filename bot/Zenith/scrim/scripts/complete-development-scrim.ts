// Trusted coordinator shell, using its existing database configuration.
// Preview first; no production competition credit or provider operation.
import {createPool} from '../src/persistence/pool.js';
import {completeDevelopmentScrim} from '../src/persistence/complete-development-scrim.js';
import {TM_LEAGUE_CONFIG} from '../src/generated/league-config.generated.js';
const args=process.argv.slice(2);
if(args.length<1||args.length>2||args.length===2&&args[1]!=='--confirm')throw Error('Usage: scrim:complete SCRIM_ID [--confirm]');
const pool=createPool();
try{
 const result=await completeDevelopmentScrim(pool,{leagueId:TM_LEAGUE_CONFIG.league.id,scrimId:args[0]!,confirm:args[1]==='--confirm'});
 console.log(JSON.stringify(result,null,2));
}catch{console.error('Development scrim completion refused or unavailable. Inspect current session and activation state before retry.');process.exitCode=1;}
finally{await pool.end();}
