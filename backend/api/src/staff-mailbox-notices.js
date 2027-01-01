import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID} from "./discord-platform.js";

export const STAFF_MAILBOX_CHANNEL_ID="1588437908422004837";
export const STAFF_MAILBOX_GUILD_ID="1545701594312474645";
const message="New mail is available in the Zenith Staff Inbox. Open the Zenith Activity to review it.";
const snow=value=>typeof value==="string"&&/^[1-9][0-9]{9,24}$/.test(value);

// One durable notice per new/reopened inbox item. No mail content or identities
// are sent to Discord. Ambiguous POSTs are held for review rather than replayed.
export async function processStaffMailboxNotices(env,db,leagueId,{fetchImpl=fetch,now=Math.floor(Date.now()/1000)}={}) {
  if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||leagueId!=="Zenith"||!db)
    return {disabled:true};
  const counts={sent:0,retry:0,failed:0,uncertain:0};
  try {
    await db.prepare("UPDATE staff_mailbox_notices SET state='uncertain',last_error='delivery_unconfirmed' "+
      "WHERE league_id=? AND state='sending' AND attempted_at<=?")
      .bind(leagueId,now-120).run();
    const rows=(await db.prepare("SELECT notice_id FROM staff_mailbox_notices WHERE league_id=? "+
      "AND state IN ('pending','retry') AND next_attempt_at<=? ORDER BY next_attempt_at,notice_id LIMIT 5")
      .bind(leagueId,now).all()).results??[];
    if(!rows.length)return counts;
    const token=env.DISCORD_BOT_TOKEN;
    const headers={Authorization:"Bot "+token};
    let verified=false;
    if(typeof token==="string"&&token.trim()&&env.DISCORD_APPLICATION_ID===DISCORD_APPLICATION_ID&&
       STAFF_GUILD_ID===STAFF_MAILBOX_GUILD_ID) {
      try {
        const get=async path=>{
          const r=await fetchImpl("https://discord.com/api/v10"+path,{headers,redirect:"error",signal:AbortSignal.timeout(7000)});
          if(!r.ok)throw Error("destination_unavailable");
          return r.json();
        };
        const [app,bot,channel]=await Promise.all([get("/oauth2/applications/@me"),get("/users/@me"),get("/channels/"+STAFF_MAILBOX_CHANNEL_ID)]);
        verified=app.id===DISCORD_APPLICATION_ID&&bot.bot===true&&(!app.bot?.id||app.bot.id===bot.id)&&
          channel.id===STAFF_MAILBOX_CHANNEL_ID&&channel.guild_id===STAFF_MAILBOX_GUILD_ID&&channel.type===0;
      }catch { /* Retry validation before attempting any send. */ }
    }
    for(const row of rows) {
      if(!verified){
        await db.prepare("UPDATE staff_mailbox_notices SET state='retry',next_attempt_at=?,last_error='destination_unverified' "+
          "WHERE league_id=? AND notice_id=? AND state IN ('pending','retry')")
          .bind(now+300,leagueId,row.notice_id).run();
        counts.retry++;continue;
      }
      const attempt=crypto.randomUUID();
      const claim=await db.prepare("UPDATE staff_mailbox_notices SET state='sending',attempt_token=?,attempted_at=?,last_error=NULL "+
        "WHERE league_id=? AND notice_id=? AND state IN ('pending','retry') AND next_attempt_at<=?")
        .bind(attempt,now,leagueId,row.notice_id,now).run();
      if(Number(claim.meta?.changes??0)!==1)continue;
      let state="uncertain",error="delivery_unconfirmed",messageId=null,next=now;
      try{
        const r=await fetchImpl("https://discord.com/api/v10/channels/"+STAFF_MAILBOX_CHANNEL_ID+"/messages",{
          method:"POST",headers:{...headers,"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(10000),
          body:JSON.stringify({content:message,allowed_mentions:{parse:[],users:[],roles:[],replied_user:false},
            nonce:"sm-"+row.notice_id,enforce_nonce:true})
        });
        if(r.ok){
          const body=await r.json();
          if(snow(body.id)&&body.channel_id===STAFF_MAILBOX_CHANNEL_ID){state="sent";error=null;messageId=body.id;}
        }else if(r.status===429){
          const seconds=Number(r.headers.get("Retry-After"));
          state="retry";error="rate_limited";next=now+Math.max(300,Math.min(3600,Number.isFinite(seconds)?Math.ceil(seconds):300));
        }else if([401,403,404].includes(r.status)){
          state="retry";error="destination_rejected";next=now+900;
        }else if(r.status>=400&&r.status<500){
          state="failed";error="discord_rejected";
        }
      }catch { /* Delivery may have occurred. */ }
      const saved=await db.prepare("UPDATE staff_mailbox_notices SET state=?,last_error=?,message_id=?,next_attempt_at=? "+
        "WHERE league_id=? AND notice_id=? AND state='sending' AND attempt_token=?")
        .bind(state,error,messageId,next,leagueId,row.notice_id,attempt).run();
      if(Number(saved.meta?.changes??0)===1)counts[state]++;
    }
  }catch {return {...counts,error:"staff_mailbox_notice_processing_unavailable"};}
  return counts;
}
