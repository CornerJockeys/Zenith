// Read-only operator review. No message body, credentials, raw route scope,
// Discord actor identifier or retry control is exposed.
export async function readDiscordDeliveryReview(db,l,now=Math.floor(Date.now()/1000)){
 const sources=[
  ["operational",`SELECT delivery_key AS id,destination_key AS key,channel_id,application_id,state,attempted_at AS started_at,completed_at,message_id,attempts FROM discord_operational_deliveries WHERE league_id=? AND state IN ('sending','uncertain','failed','retry') ORDER BY CASE WHEN state IN ('sending','uncertain') THEN 0 ELSE 1 END,attempted_at DESC,delivery_key LIMIT 50`],
  ["competition_test",`SELECT test_id AS id,destination_key AS key,channel_id,NULL AS application_id,state,requested_at AS started_at,completed_at,NULL AS message_id,1 AS attempts FROM discord_destination_test_attempts WHERE league_id=? AND state IN ('requested','uncertain','failed','retry') ORDER BY CASE WHEN state IN ('requested','uncertain') THEN 0 ELSE 1 END,requested_at DESC,test_id LIMIT 50`],
  ["ops_action",`SELECT action_id AS id,destination_key AS key,channel_id,application_id,state,requested_at AS started_at,completed_at,message_id,1 AS attempts,kind,expires_at FROM discord_service_destination_actions WHERE league_id=? AND state IN ('queued','claimed','uncertain','failed') ORDER BY CASE WHEN state IN ('claimed','uncertain') THEN 0 ELSE 1 END,requested_at DESC,action_id LIMIT 50`],
  ["worker_test",`SELECT test_id AS id,destination_key AS key,channel_id,application_id,state,requested_at AS started_at,completed_at,message_id,1 AS attempts FROM discord_worker_service_tests WHERE league_id=? AND state IN ('sending','uncertain','failed') ORDER BY CASE WHEN state IN ('sending','uncertain') THEN 0 ELSE 1 END,requested_at DESC,test_id LIMIT 50`]
 ];
 const groups=await Promise.all(sources.map(async([source,sql])=>{
  const rows=(await db.prepare(sql).bind(l).all()).results??[];
  return {source,truncated:rows.length===50,items:rows.map(x=>({id:x.id,key:x.key,channelId:x.channel_id,applicationId:x.application_id,state:x.state,reviewState:x.state==="claimed"&&x.expires_at<=now||["sending","requested"].includes(x.state)&&x.started_at<=now-120?"uncertain":x.state==="queued"&&x.expires_at<=now?"expired":x.state,startedAt:x.started_at,completedAt:x.completed_at,messageId:x.message_id,attempts:x.attempts,kind:x.kind??null}))};
 }));
 return {schema:"zenith.discord-delivery-review.v1",groups};
}
