import {PLAYER_REGISTRATION_CONFIG,TICKETING_CONFIG} from "./discord-platform.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const tagKey=x=>typeof x==="string"&&/^[a-z][a-z0-9_-]{0,63}$/.test(x);
const fail=x=>{throw Error(x);};
const valid=x=>snow(x)?x:null;
// Explicit registry of known static destinations; guild and purpose come only
// from trusted platform config, never from the request. Historical IDs and
// interaction replies are not settings. Do not manufacture a replay dump.
export function serviceDestinationDefinitions(registration=PLAYER_REGISTRATION_CONFIG,ticketing=TICKETING_CONFIG){
 const rows=[];
 const add=(key,label,group,guildId,legacyChannelId,consumers,requirements,disabledEffect)=>{
  if(!snow(guildId))fail("destination_validation_unavailable");
  rows.push({key,label,group,guildId,legacyChannelId:valid(legacyChannelId),consumers,requirements,disabledEffect});
 };
 if(registration)add("registration_log","Player registration log","Registration",registration.logGuildId,registration.logChannelId,["ops"],"Registration log visibility; actual OPS bot identity and text send permissions.","Suppress log messages only; preserve registration and role synchronization.");
 if(ticketing){
  add("ticket_parent","Ticket opening / private-thread parent","Tickets",ticketing.guildId,ticketing.openChannelId,["worker","ops"],"Ordinary text parent, private thread creation, member addition and thread management.","Block new tickets; existing threads and records remain accessible.");
  add("ticket_transcripts","Ticket transcripts","Tickets",ticketing.guildId,ticketing.transcriptChannelId,["worker","ops"],"Restricted transcript audience and attachment permissions; both consumers.","Block transcript-dependent closure; preserve existing tickets and archives.");
  if(!Array.isArray(ticketing.tags))fail("destination_validation_unavailable");
  const seen=new Set();
  for(const tag of ticketing.tags){
   if(!tagKey(tag?.id)||seen.has(tag.id))fail("destination_validation_unavailable");
   seen.add(tag.id);
   add("ticket_staff."+tag.id,(String(tag.label??tag.id).slice(0,100))+" staff routing","Tickets",ticketing.staffGuildId,tag.staffChannelId,["worker","ops"],"Restricted staff audience for this tag; both consumers.","Suppress staff-channel notice only; preserve private thread and staff inbox.");
  }
 }
 return rows;
}
const latest=(db,l,k)=>db.prepare("SELECT * FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=? ORDER BY revision DESC LIMIT 1").bind(l,k).first();
const dto=(d,r)=>({...d,revision:r?.revision??0,mode:r?.mode??"legacy",channelId:r?.channel_id??null,stagedAt:r?.recorded_at??null,activeChannelId:d.legacyChannelId,activeSource:"platform_legacy",validationState:"ownership_and_privacy_pending",draftScopeCurrent:!r||(r.guild_id===d.guildId&&r.legacy_channel_id===d.legacyChannelId)});
export async function readServiceDestinationDrafts(db,leagueId){
 const defs=serviceDestinationDefinitions();
 return {schema:"zenith.discord-service-destination-drafts.v1",applied:false,destinations:await Promise.all(defs.map(async d=>dto(d,await latest(db,leagueId,d.key))))};
}
export async function saveServiceDestinationDraft(db,a,b,recheck=async()=>true){
 if(!a||typeof a.leagueId!=="string"||!a.leagueId||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="channelId,confirm,expectedRevision,key,mode"||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||!["legacy","disabled","assigned"].includes(b.mode)||(b.mode==="assigned"?!snow(b.channelId):b.channelId!==null))fail("invalid_destination_draft");
 const d=serviceDestinationDefinitions().find(d=>d.key===b.key);
 if(!d)fail("invalid_destination_draft");
 if(((await latest(db,a.leagueId,d.key))?.revision??0)!==b.expectedRevision)fail("destination_revision_conflict");
 if(!await recheck())fail("league_admin_required");
 const revision=b.expectedRevision+1,now=Math.floor(Date.now()/1000);
 try{await db.prepare("INSERT INTO discord_service_destination_drafts(league_id,destination_key,revision,mode,channel_id,guild_id,legacy_channel_id,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(a.leagueId,d.key,revision,b.mode,b.channelId,d.guildId,d.legacyChannelId,a.actorTmidNumber,now).run();}
 catch(e){if(String(e?.message).includes("destination_revision_conflict"))fail("destination_revision_conflict");throw e;}
 return dto(d,{revision,mode:b.mode,channel_id:b.channelId,guild_id:d.guildId,legacy_channel_id:d.legacyChannelId,recorded_at:now});
}
