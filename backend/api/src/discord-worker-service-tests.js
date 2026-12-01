import {serviceActivationConfigured} from "./discord-service-destination-activation.js";
import {readServiceDestination,resolveWorkerServiceDestination} from "./discord-service-destination-routing.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const fail=x=>{throw Error(x);};
export async function testWorkerServiceDestination(env,db,a,b,recheck=async()=>true,{resolve=resolveWorkerServiceDestination,post=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!serviceActivationConfigured(env))fail("destination_validation_unavailable");
 if(typeof a?.leagueId!=="string"||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="confirm,expectedRevision,expectedScope,key"||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1||typeof b.expectedScope!=="string"||b.expectedScope.length>1024)fail("invalid_destination_activation");
 const l=a.leagueId,k=b.key,r=await readServiceDestination(db,l,k,"worker");
 if(r.state!=="candidate"||r.revision!==b.expectedRevision||r.scope!==b.expectedScope||r.workerApplicationId!==env.DISCORD_APPLICATION_ID)fail("destination_revision_conflict");
 if(!await recheck())fail("league_admin_required");
 const ready=await resolve(env,db,l,k);
 if(ready.state!=="ready"||ready.scope!==r.scope||ready.channelId!==r.channelId||ready.workerApplicationId!==r.workerApplicationId)fail("destination_validation_unavailable");
 if(!await recheck())fail("league_admin_required");
 const id=crypto.randomUUID(),now=clock();
 const claim=await db.prepare(`INSERT INTO discord_worker_service_tests(test_id,league_id,destination_key,revision,route_scope,guild_id,channel_id,application_id,actor_tmid_number,requested_at,state)
 SELECT ?,?,?,?,?,?,?,?,?,?,'sending' WHERE EXISTS(SELECT 1 FROM league_settings WHERE league_id=? AND setting_key=? AND setting_json=?)
 AND NOT EXISTS(SELECT 1 FROM discord_worker_service_tests x WHERE x.league_id=? AND (x.requested_at>? OR (x.destination_key=? AND x.state IN ('sending','uncertain') AND NOT EXISTS(SELECT 1 FROM discord_delivery_reconciliations r WHERE r.league_id=x.league_id AND r.source='worker_test' AND r.destination_key=x.destination_key AND r.attempt_id=x.test_id AND r.observed_state=x.state AND r.started_at=x.requested_at AND r.attempts=1 AND r.completed_at IS x.completed_at AND r.disposition IN ('message_found','not_found')))))`).bind(id,l,k,r.revision,r.scope,r.guildId,r.channelId,r.workerApplicationId,a.actorTmidNumber,now,l,"discord.service_destination.active."+k,String(r.revision),l,now-60,k).run();
 if(!claim.meta?.changes)fail("destination_action_blocked");
 let state="skipped",messageId=null;
 try{
  const current=await readServiceDestination(db,l,k,"worker");
  if(current.state==="candidate"&&current.scope===r.scope&&current.workerApplicationId===env.DISCORD_APPLICATION_ID&&await recheck()){
   state="uncertain";
   const response=await post("https://discord.com/api/v10/channels/"+r.channelId+"/messages",{method:"POST",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN,"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(10000),body:JSON.stringify({content:"Zenith channel configuration test. No action is required.",allowed_mentions:{parse:[]},nonce:id.replace(/-/g,"").slice(0,24),enforce_nonce:true})});
   if(response.ok){const m=await response.json();if(snow(m?.id)&&m.channel_id===r.channelId){state="sent";messageId=m.id;}}
   else if(response.status>=400&&response.status<500)state="failed";
  }
 }catch{}
 try{const finish=await db.prepare("UPDATE discord_worker_service_tests SET state=?,completed_at=?,message_id=? WHERE league_id=? AND test_id=? AND state='sending'").bind(state,clock(),messageId,l,id).run();if(!finish.meta?.changes){state="uncertain";messageId=null;}}catch{state="uncertain";messageId=null;}
 return {testId:id,state,channelId:r.channelId,messageId};
}
