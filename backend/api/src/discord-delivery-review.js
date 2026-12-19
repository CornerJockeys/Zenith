// Fixed, trusted source projections. Human findings are independent from
// provider receipts and never reset or replay a domain delivery.
const sources=Object.freeze({
 operational:{table:"discord_operational_deliveries",id:"delivery_key",started:"attempted_at",attempts:"attempts",app:"application_id",message:"message_id",kind:"NULL",expiry:"NULL",states:"'sending','uncertain','failed','retry'",eligible:"state IN ('uncertain','failed') OR (state='sending' AND attempted_at<=?)"},
 competition_test:{table:"discord_destination_test_attempts",id:"test_id",started:"requested_at",attempts:"1",app:"NULL",message:"NULL",kind:"NULL",expiry:"NULL",states:"'requested','uncertain','failed','retry'",eligible:"state IN ('uncertain','failed') OR (state='requested' AND requested_at<=?)"},
 ops_action:{table:"discord_service_destination_actions",id:"action_id",started:"requested_at",attempts:"1",app:"application_id",message:"message_id",kind:"kind",expiry:"expires_at",states:"'queued','claimed','uncertain','failed'",eligible:"state IN ('uncertain','failed') OR (state='claimed' AND expires_at<=?)"},
 worker_test:{table:"discord_worker_service_tests",id:"test_id",started:"requested_at",attempts:"1",app:"application_id",message:"message_id",kind:"NULL",expiry:"NULL",states:"'sending','uncertain','failed'",eligible:"state IN ('uncertain','failed') OR (state='sending' AND requested_at<=?)"}
});
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const safeId=x=>typeof x==="string"&&/^(?:[0-9a-f]{64}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.test(x);
const fail=x=>{throw Error(x);};
const projection=s=>`${s.id} AS id,destination_key AS key,channel_id,${s.app} AS application_id,state,${s.started} AS started_at,completed_at,${s.message} AS message_id,${s.attempts} AS attempts,${s.kind} AS kind,${s.expiry} AS expires_at`;
const eligible=(x,now)=>["uncertain","failed"].includes(x.state)||x.state==="claimed"&&x.expires_at<=now-120||["sending","requested"].includes(x.state)&&x.started_at<=now-120;
export async function readDiscordDeliveryReview(db,l,now=Math.floor(Date.now()/1000)){
 const groups=await Promise.all(Object.entries(sources).map(async([source,s])=>{
  const rows=(await db.prepare(`SELECT x.*,r.disposition,r.observed_message_id,r.recorded_at AS reviewed_at,r.actor_tmid_number AS reviewed_by FROM (SELECT ${projection(s)} FROM ${s.table} WHERE league_id=? AND state IN (${s.states})) x LEFT JOIN discord_delivery_reconciliations r ON r.league_id=? AND r.source=? AND r.destination_key=x.key AND r.attempt_id=x.id AND r.observed_state=x.state AND r.started_at=x.started_at AND r.attempts=x.attempts AND r.completed_at IS x.completed_at ORDER BY CASE WHEN r.reconciliation_id IS NULL THEN 0 ELSE 1 END,CASE WHEN x.state IN ('sending','uncertain','claimed','requested') THEN 0 ELSE 1 END,x.started_at DESC,x.id LIMIT 50`).bind(l,l,source).all()).results??[];
  return {source,truncated:rows.length===50,items:rows.map(x=>({id:x.id,key:x.key,channelId:x.channel_id,applicationId:x.application_id,state:x.state,reviewState:x.state==="claimed"&&x.expires_at<=now||["sending","requested"].includes(x.state)&&x.started_at<=now-120?"uncertain":x.state==="queued"&&x.expires_at<=now?"expired":x.state,startedAt:x.started_at,completedAt:x.completed_at,messageId:x.message_id,attempts:x.attempts,kind:x.kind??null,canReconcile:!x.disposition&&eligible(x,now),reconciliation:x.disposition?{disposition:x.disposition,observedMessageId:x.observed_message_id,recordedAt:x.reviewed_at,actorTmidNumber:x.reviewed_by}:null}))};
 }));
 return {schema:"zenith.discord-delivery-review.v1",groups};
}
export async function reconcileDiscordDelivery(db,a,b,recheck=async()=>true,now=Math.floor(Date.now()/1000)){
 if(typeof a?.leagueId!=="string"||!a.leagueId||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="attemptId,attempts,channelId,completedAt,confirm,disposition,key,observedMessageId,source,startedAt,state"||b.confirm!==true||!Object.hasOwn(sources,b.source)||!safeId(b.attemptId)||typeof b.key!=="string"||b.key.length>100||!snow(b.channelId)||!Number.isSafeInteger(b.startedAt)||!Number.isSafeInteger(b.attempts)||b.attempts<1||!(b.completedAt===null||Number.isSafeInteger(b.completedAt))||!["message_found","not_found","closed_no_retry"].includes(b.disposition)||(b.disposition==="message_found"?!snow(b.observedMessageId):b.observedMessageId!==null))fail("invalid_destination_activation");
 const l=a.leagueId,s=sources[b.source],row=await db.prepare(`SELECT ${projection(s)} FROM ${s.table} WHERE league_id=? AND destination_key=? AND ${s.id}=?`).bind(l,b.key,b.attemptId).first();
 if(!row||row.state!==b.state||row.channel_id!==b.channelId||row.started_at!==b.startedAt||row.completed_at!==b.completedAt||row.attempts!==b.attempts||!eligible(row,now))fail("destination_revision_conflict");
 if(!await recheck())fail("league_admin_required");
 const id=crypto.randomUUID();
 try{
  const r=await db.prepare(`INSERT INTO discord_delivery_reconciliations(reconciliation_id,league_id,source,destination_key,attempt_id,observed_state,started_at,completed_at,attempts,channel_id,disposition,observed_message_id,actor_tmid_number,recorded_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ${s.table} WHERE league_id=? AND destination_key=? AND ${s.id}=? AND state=? AND channel_id=? AND ${s.started}=? AND completed_at IS ? AND ${s.attempts === "1" ? "1" : "attempts"}=? AND (${s.eligible}))`).bind(id,l,b.source,b.key,b.attemptId,b.state,b.startedAt,b.completedAt,b.attempts,b.channelId,b.disposition,b.observedMessageId,a.actorTmidNumber,now,l,b.key,b.attemptId,b.state,b.channelId,b.startedAt,b.completedAt,b.attempts,now-120).run();
  if(!r.meta?.changes)fail("destination_revision_conflict");
 }catch(e){if(String(e?.message).includes("UNIQUE constraint")||e?.message==="destination_revision_conflict")fail("destination_revision_conflict");throw e;}
 return {reconciliationId:id,disposition:b.disposition,transportState:b.state,deliveryChanged:false};
}
