// Independently gated private applicant notices and league approval logs.
// No route inheritance or fallback. Application and registration remain authoritative.
import { DISCORD_APPLICATION_ID, STAFF_GUILD_ID, LEAGUE_GUILD_ID, PLAYER_REGISTRATION_CONFIG, SEASON_REGISTRATION_NOTICE_CONFIG } from "./discord-platform.js";
import { getLeagueSettings } from "./league-config.js";
import { validateServiceChannel } from "./discord-service-channel-validation.js";

const snow = value => typeof value === "string" && /^[1-9]\d{9,24}$/.test(value);
const enabled = (env,kind) => env?.ZENITH_COMPETITION_ENVIRONMENT === "production" &&
  (kind==="approval"?env.SEASON_REGISTRATION_APPROVAL_NOTICES_ENABLED:env.SEASON_REGISTRATION_NOTICES_ENABLED) === "true";
const purposeFor = kind => kind==="approval"?"season_registration_approval":"season_registration_notice";
// Display names are untrusted text, even when obtained from a verified profile.
function noticeName(value) {
  const name=String(value??"").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim();
  return (Array.from(name).slice(0,100).join("")||"Unavailable")
    .replace(/[\\`*_~|>\[\]<]/g,character=>"\\"+character).replace(/@/g,"@\u200b");
}
const ranks = ["member","lead","head"].map(rank => "discord.role.staff."+rank);
const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
  new TextEncoder().encode(value))), n => n.toString(16).padStart(2,"0")).join("");

async function readRoute(env,db,leagueId,kind) {
  if(!enabled(env,kind))return null;
  if(kind==="approval"){
    const guildId=PLAYER_REGISTRATION_CONFIG?.logGuildId;
    const channelId=PLAYER_REGISTRATION_CONFIG?.logChannelId;
    const applicationId=env?.DISCORD_APPLICATION_ID;
    if(!snow(guildId)||guildId!==LEAGUE_GUILD_ID||!snow(channelId)||
        applicationId!==DISCORD_APPLICATION_ID||!snow(applicationId)||
        typeof env.DISCORD_BOT_TOKEN!=="string"||!env.DISCORD_BOT_TOKEN.trim())return null;
    return {guildId,channelId,applicationId,scope:JSON.stringify([guildId,channelId,applicationId,"approval"])};
  }
  const guildId=SEASON_REGISTRATION_NOTICE_CONFIG?.guildId;
  const channelId=SEASON_REGISTRATION_NOTICE_CONFIG?.channelId;
  const applicationId=env?.DISCORD_APPLICATION_ID;
  if(!enabled(env,kind)||!snow(guildId)||guildId!==STAFF_GUILD_ID||!snow(channelId)||
      !snow(applicationId)||applicationId!==DISCORD_APPLICATION_ID||
      typeof env.DISCORD_BOT_TOKEN!=="string"||!env.DISCORD_BOT_TOKEN.trim())return null;
  const settings=await getLeagueSettings(db,leagueId);
  const staffRoles=ranks.map(key=>settings[key]);
  const admin=settings["discord.role.league_admin"];
  if(admin)staffRoles.push(admin);
  const prohibited=["discord.role.league_member","discord.role.registered","discord.role.quarantine",
    "discord.role.testing","discord.role.franchise.gm","discord.role.franchise.agm","discord.role.franchise.captain"]
    .map(key=>settings[key]);
  if(staffRoles.some(id=>!snow(id)||id===guildId||prohibited.includes(id)))return null;
  const roles=[...new Set(staffRoles)].sort();
  return {guildId,channelId,applicationId,staffRoles:roles,
    scope:JSON.stringify([guildId,channelId,applicationId,roles])};
}

export function formatPlayerRegistered(player,roleAssigned){
 const id=String(player.discord_user_id??"");
 const account=String(player.tm_account_id??"");
 const validAccount=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(account);
 const mention=snow(id)?"<@"+id+">":noticeName(player.discord_name);
 return ["**Player Registered**","Player: "+mention,"TMID: **TM"+Number(player.accepted_tmid_number)+"**",
  "Trackmania: **"+noticeName(player.tm_name)+"**",
  "TMIO: "+(validAccount?"https://trackmania.io/#/player/"+account:"Unavailable"),
  "TM Account ID: "+(validAccount?"`"+account+"`":"Unavailable"),
  "Registered by: "+mention,
  roleAssigned?"Registration role assigned.":"Registration role not assigned."
 ].join("\n");
}

// Only an unresolved, current submission with an existing Staff Inbox item
// is eligible. Newer submission transitions supersede older unsent alerts.
const current = "EXISTS (SELECT 1 FROM applications a WHERE a.league_id=n.league_id "+
  "AND a.application_id=n.application_id AND a.season_id IS NOT NULL AND "+
  "((n.kind='applicant' AND a.status='submitted' AND a.age_years>=16 AND a.tm_account_id IS NOT NULL) "+
  "OR (n.kind='approval' AND a.status='accepted' AND EXISTS (SELECT 1 FROM season_registrations r "+
  "JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number "+
  "WHERE r.league_id=a.league_id AND r.season_id=a.season_id AND r.tmid_number=a.accepted_tmid_number "+
  "AND r.status='active' AND p.membership_status='active')))) "+
  "AND NOT EXISTS (SELECT 1 FROM season_registration_notices later WHERE later.league_id=n.league_id "+
  "AND later.application_id=n.application_id AND later.notice_id>n.notice_id)";
const inbox = "(n.kind='approval' OR EXISTS (SELECT 1 FROM staff_inbox_items si WHERE si.league_id=n.league_id "+
  "AND si.item_id='application:'||n.application_id AND si.entity_type='application' "+
  "AND si.entity_id=n.application_id AND si.category='applications' AND si.status<>'resolved'))";

const pending = "state IN ('pending','retry')";
async function defer(db,row,now,error) {
  await db.prepare("UPDATE season_registration_notices SET state='retry',next_attempt_at=?,last_error=? "+
    "WHERE league_id=? AND notice_id=? AND "+pending+" AND next_attempt_at<=?")
    .bind(now+900,error,row.league_id,row.notice_id,now).run();
}
async function skip(db,row,now,error) {
  await db.prepare("UPDATE season_registration_notices SET state='skipped',completed_at=?,last_error=? "+
    "WHERE league_id=? AND notice_id=? AND "+pending+" AND next_attempt_at<=?")
    .bind(now,error,row.league_id,row.notice_id,now).run();
}

export async function processSeasonRegistrationNotices(env,db,leagueId,{
  fetchImpl=fetch,now=Math.floor(Date.now()/1000),limit=2
}={}) {
  const applicantEnabled=enabled(env,"applicant"),approvalEnabled=enabled(env,"approval");
  if((!applicantEnabled&&!approvalEnabled)||!db)return {disabled:true,processed:0};
  const counts={processed:0,sent:0,retry:0,skipped:0,failed:0,uncertain:0};
  const bounded=Math.max(1,Math.min(3,Number.isSafeInteger(limit)?limit:2));
  try {
    // A crash after a durable claim may have sent a message. Never automatically
    // replay an ambiguous send, even after Discord's nonce window has expired.
    await db.prepare("UPDATE season_registration_notices SET state='uncertain',completed_at=?,last_error='delivery_unconfirmed' "+
      "WHERE notice_id IN (SELECT notice_id FROM season_registration_notices WHERE league_id=? "+
      "AND state='sending' AND attempted_at<=? ORDER BY attempted_at LIMIT 3)")
      .bind(now,leagueId,now-120).run();
    const rows=(await db.prepare("SELECT n.*, ("+current+") AS is_current, ("+inbox+") AS has_inbox "+
      "FROM season_registration_notices n WHERE n.league_id=? AND n."+pending+" AND n.next_attempt_at<=? "+
      "AND ((n.kind='applicant' AND ?=1) OR (n.kind='approval' AND ?=1)) "+
      "ORDER BY n.next_attempt_at,n.notice_id LIMIT ?").bind(leagueId,now,Number(applicantEnabled),Number(approvalEnabled),bounded).all()).results??[];
    for(const row of rows) {
      counts.processed++;
      if(!row.is_current){await skip(db,row,now,"submission_no_longer_pending");counts.skipped++;continue;}
      if(!row.has_inbox){await defer(db,row,now,"staff_inbox_unavailable");counts.retry++;continue;}
      const purpose=purposeFor(row.kind);
      let route;
      try {
        route=await readRoute(env,db,leagueId,row.kind);
        if(!route)throw Error("destination_unavailable");
        if(row.route_scope&&row.route_scope!==route.scope){
          await skip(db,row,now,"route_changed");counts.skipped++;continue;
        }
        const lookup=async path=>{
          const response=await fetchImpl("https://discord.com/api/v10"+path,{
            headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},redirect:"manual",signal:AbortSignal.timeout(7000)
          });
          if(!response.ok)throw Error("destination_validation_unavailable");
          return response.json();
        };
        const proof=await validateServiceChannel({key:purpose,...route,legacyChannelId:route.channelId},lookup);
        const after=await readRoute(env,db,leagueId,row.kind);
        if(!after||after.scope!==route.scope||proof.guildId!==route.guildId||
            proof.channelId!==route.channelId||proof.applicationId!==route.applicationId)
          throw Error("destination_unavailable");
      } catch {
        await defer(db,row,now,"destination_privacy_or_permissions_unconfirmed");
        counts.retry++;continue;
      }
      let registrationRoleAssigned=false;
      if(row.kind==="approval"){
        // A failed read can be retried safely before any message is sent.
        const subject=await db.prepare("SELECT discord_user_id FROM applications WHERE league_id=? AND application_id=?")
          .bind(leagueId,row.application_id).first();
        if(!snow(subject?.discord_user_id)){await defer(db,row,now,"registration_identity_unavailable");counts.retry++;continue;}
        try{
          const member=await fetchImpl("https://discord.com/api/v10/guilds/"+route.guildId+"/members/"+subject.discord_user_id,{
            headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},redirect:"manual",signal:AbortSignal.timeout(7000)
          });
          if(member.ok){
            const data=await member.json();
            if(!Array.isArray(data.roles))throw Error("member_unavailable");
            registrationRoleAssigned=data.roles.map(String).includes(PLAYER_REGISTRATION_CONFIG.registeredRoleId);
          }else{
            const detail=await member.json().catch(()=>null);
            if(member.status!==404||detail?.code!==10007)throw Error("member_unavailable");
          }
        }catch{await defer(db,row,now,"registration_role_unconfirmed");counts.retry++;continue;}
      }
      const attempt=crypto.randomUUID();
      // Compare-and-set claim and recheck the authoritative submission/inbox.
      const claim=await db.prepare("UPDATE season_registration_notices AS n SET state='sending',attempt_token=?,"+
        "attempted_at=?,attempts=attempts+1,route_scope=?,last_error=NULL WHERE league_id=? AND notice_id=? "+
        "AND "+pending+" AND next_attempt_at<=? AND (route_scope IS NULL OR route_scope=?) AND "+current+" AND "+inbox)
        .bind(attempt,now,route.scope,leagueId,row.notice_id,now,route.scope).run();
      if(Number(claim.meta?.changes??0)!==1)continue;
      let state="uncertain",error="delivery_unconfirmed",messageId=null,retryAt=now;
      try {
        const applicant=await db.prepare("SELECT a.discord_name,a.discord_user_id,a.tm_name,a.tm_account_id,a.accepted_tmid_number FROM season_registration_notices n "+
          "JOIN applications a ON a.league_id=n.league_id AND a.application_id=n.application_id "+
          "WHERE n.league_id=? AND n.notice_id=? AND n.state='sending' AND n.attempt_token=? AND "+current+" AND "+inbox)
          .bind(leagueId,row.notice_id,attempt).first();
        if(!applicant){state="skipped";error="submission_no_longer_pending";}
        else {
        const nonce=(await digest(JSON.stringify([leagueId,row.application_id,row.notice_id,purpose]))).slice(0,24);
        const response=await fetchImpl("https://discord.com/api/v10/channels/"+route.channelId+"/messages",{
          method:"POST",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN,"Content-Type":"application/json"},
          redirect:"manual",signal:AbortSignal.timeout(10000),
          body:JSON.stringify(row.kind==="approval"?{
            content:formatPlayerRegistered(applicant,registrationRoleAssigned),
            allowed_mentions:{parse:[],users:[applicant.discord_user_id]},nonce,enforce_nonce:true
          }:{
            embeds:[{title:"New Season Registration",
              description:"A new seasonal registration is awaiting staff review.",
              fields:[{name:"Discord",value:noticeName(applicant.discord_name)},
                {name:"Trackmania",value:noticeName(applicant.tm_name)},
                {name:"Status",value:"Pending review"}],
              footer:{text:"Open the Zenith Activity Staff Inbox."}}],
            allowed_mentions:{parse:[]},nonce,enforce_nonce:true
          })
        });
        if(response.ok) {
          const body=await response.json();
          if(snow(body?.id)&&body.channel_id===route.channelId){state="sent";error=null;messageId=body.id;}
        } else if(response.status===429) {
          const seconds=Number(response.headers.get("Retry-After"));
          retryAt=now+Math.max(300,Math.min(3600,Number.isFinite(seconds)?Math.ceil(seconds):300));
          state="retry";error="rate_limited";
        } else if(response.status>=400&&response.status<500) {
          state="failed";error="discord_rejected";
        }
        }
      } catch { /* A lost response is not proof of non-delivery. */ }
      const saved=await db.prepare("UPDATE season_registration_notices SET state=?,next_attempt_at=?,completed_at=?,"+
        "message_id=?,last_error=? WHERE league_id=? AND notice_id=? AND state='sending' AND attempt_token=?")
        .bind(state,retryAt,state==="retry"?null:now,messageId,error,leagueId,row.notice_id,attempt).run();
      if(Number(saved.meta?.changes??0)===1)counts[state]++;
      else counts.uncertain++;
    }
  } catch {
    // Maintenance failures must not interfere with registrations or other cron work.
    return {...counts,error:"registration_notice_maintenance_unavailable"};
  }
  return counts;
}
