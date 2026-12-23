import {resolveOperationalDestination,readOperationalDestination} from "./discord-operational-routing.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const outcome=(state,error=null)=>({state,error,posted:state==="sent",skipped:["skipped","failed","uncertain"].includes(state)});
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x))),n=>n.toString(16).padStart(2,"0")).join("");
// A stable domain event key survives lease expiry, process crashes and route edits.
// No POST is attempted unless its durable transport boundary is recorded first.
export async function deliverOperationalMessage(env,db,leagueId,key,eventKey,content,{resolve=resolveOperationalDestination,post=fetch,components=[],mentionUsers=[]}={}){
 if((env?.ZENITH_COMPETITION_ENVIRONMENT??"production")!=="production")return outcome("skipped","environment_locked");
 if(typeof eventKey!=="string"||!eventKey||eventKey.length>1024||typeof content!=="string"||!content||content.length>2000)return outcome("failed","invalid_delivery");
 if(!Array.isArray(components)||components.length>5||!Array.isArray(mentionUsers)||mentionUsers.length>100||mentionUsers.some(x=>!snow(x)))return outcome("failed","invalid_delivery");
 const deliveryKey=await digest(JSON.stringify([leagueId,key,eventKey])),where="league_id=? AND destination_key=? AND delivery_key=?",args=[leagueId,key,deliveryKey];
 const read=()=>db.prepare("SELECT * FROM discord_operational_deliveries WHERE "+where).bind(...args).first();
 const priorOutcome=row=>row.state==="sending"?outcome("uncertain","delivery_unconfirmed"):{...outcome(row.state,"previous_delivery"),...(row.state==="sent"?{messageId:row.message_id,channelId:row.channel_id,routeScope:row.route_scope}:{})};
 let prior,route;
 try{
  prior=await read();
  if(prior&&prior.state!=="retry")return priorOutcome(prior);
  route=await resolve(env,db,leagueId,key);
 }catch{return outcome("retry","route_unavailable");}
 if(route.state==="skipped")return outcome("skipped",route.reason);
 if(route.state!=="ready"||!snow(route.channelId)||!snow(route.applicationId)||typeof route.scope!=="string")return outcome("retry","route_unavailable");
 const token=env?.DISCORD_BOT_TOKEN;
 if(typeof token!=="string"||!token.trim())return outcome("retry","token_unavailable");
 // Never move a previously attempted message to a different route.
 if(prior&&(prior.channel_id!==route.channelId||prior.application_id!==route.applicationId||prior.route_scope!==route.scope))return outcome("skipped","route_changed");
 const attempt=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
 const claim=prior
  ?db.prepare("UPDATE discord_operational_deliveries SET state='sending',attempt_token=?,attempts=attempts+1,attempted_at=?,completed_at=NULL WHERE "+where+" AND state='retry' AND attempt_token=?").bind(attempt,now,...args,prior.attempt_token)
  :db.prepare("INSERT OR IGNORE INTO discord_operational_deliveries(league_id,destination_key,delivery_key,channel_id,application_id,route_scope,state,attempt_token,attempts,attempted_at) VALUES(?,?,?,?,?,?,'sending',?,1,?)").bind(...args,route.channelId,route.applicationId,route.scope,attempt,now);
 try{if(!(await claim.run()).meta?.changes){const winner=await read();return winner?priorOutcome(winner):outcome("retry","claim_unavailable");}}catch{return outcome("retry","claim_unavailable");}
 let state="uncertain",error="delivery_unconfirmed",messageId=null;
 try{
  const current=await readOperationalDestination(db,leagueId,key);
  if(current.state!=="candidate"||current.scope!==route.scope||current.channelId!==route.channelId||env.DISCORD_APPLICATION_ID!==route.applicationId){state="skipped";error="route_changed";}
  else{
   const response=await post("https://discord.com/api/v10/channels/"+route.channelId+"/messages",{method:"POST",headers:{Authorization:"Bot "+token,"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(10000),body:JSON.stringify({content,allowed_mentions:{parse:[],...(mentionUsers.length?{users:[...new Set(mentionUsers)]}:{})},...(components.length?{components}:{}),nonce:deliveryKey.slice(0,24),enforce_nonce:true})});
   if(response.ok){const body=await response.json();if(snow(body?.id)&&body.channel_id===route.channelId){state="sent";error=null;messageId=body.id;}}
   else if(response.status===429){state="retry";error="rate_limited";}
   else if(response.status>=400&&response.status<500){state="failed";error="discord_rejected";}
  }
 }catch{}
 try{
  const finish=await db.prepare("UPDATE discord_operational_deliveries SET state=?,completed_at=?,message_id=? WHERE "+where+" AND state='sending' AND attempt_token=?").bind(state,Math.floor(Date.now()/1000),messageId,...args,attempt).run();
  if(!finish.meta?.changes)return outcome("uncertain","delivery_unconfirmed");
 }catch{return outcome("uncertain","delivery_unconfirmed");}
 return {...outcome(state,error),...(state==="sent"?{messageId,channelId:route.channelId,routeScope:route.scope}:{})};
}
