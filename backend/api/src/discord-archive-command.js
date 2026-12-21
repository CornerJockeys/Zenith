import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID} from './discord-platform.js';
import {readSeasonArchiveRequest,requestSeasonArchive,weeklyArchiveSchedule} from './season-archive-operations.js';
import {readWeeklyArchiveStatus} from './season-weekly-archive.js';
import {readWeeklyPublicationStatus,requestWeeklyArchivePublication} from './season-weekly-publication.js';
const reply=content=>Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const dateKey=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
export async function handleDiscordArchiveCommand(interaction,env,leagueId,{now=Math.floor(Date.now()/1000),read=readSeasonArchiveRequest,request=requestSeasonArchive,requestWeekly=requestWeeklyArchivePublication}={}){
 const actor=interaction?.member?.user?.id;
 if(interaction?.type!==2||interaction.data?.name!=='archive'||interaction.application_id!==DISCORD_APPLICATION_ID||!STAFF_GUILD_ID||interaction.guild_id!==STAFF_GUILD_ID||
 typeof actor!=='string'||!/^\d{5,32}$/.test(actor)||interaction.member.user.bot===true)return reply('Archive command access denied.');
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||env.SEASON_ARCHIVE_COMMAND_ENABLED!=='true'||!env.OPS_CONTROL_DB)return reply('Archive commands are not enabled.');
 const db=env.OPS_CONTROL_DB;
 const admin=await db.prepare("SELECT p.tmid_number FROM player_records p JOIN league_admins a ON a.league_id=p.league_id AND a.tmid_number=p.tmid_number WHERE p.league_id=? AND p.discord_user_id=? AND p.membership_status='active' AND a.status='active'").bind(leagueId,actor).first();
 if(!admin||!Number.isSafeInteger(admin.tmid_number)||admin.tmid_number<1)return reply('Archive command access denied.');
 const options=interaction.data.options,sub=options?.[0],fields=sub?.options??[];
 if(!Array.isArray(options)||options.length!==1||sub.type!==1||!Array.isArray(fields)||!['status','publish','weekly-status','weekly-publish'].includes(sub.name))return reply('Invalid archive command.');
 if(sub.name==='weekly-status'||sub.name==='weekly-publish'){
  const season=fields.find(f=>f.name==='season'),date=fields.find(f=>f.name==='date'),confirm=fields.find(f=>f.name==='confirm');
  const validScope=season?.type===3&&key(season.value)&&date?.type===3&&dateKey(date.value);
  if(sub.name==='weekly-publish'){
   if(fields.length!==3||!validScope||confirm?.type!==5||confirm.value!==true||typeof interaction.id!=='string'||!/^\d{5,32}$/.test(interaction.id))return reply('Enter season, Eastern due date (YYYY-MM-DD), and explicitly confirm publication.');
   try{
    const r=await requestWeekly(env,{leagueId,seasonId:season.value,dueDate:date.value,actorTmidNumber:admin.tmid_number,requestId:interaction.id,confirm:true},{now});
    return reply('**Weekly archive — '+season.value+' / '+date.value+'**\nRepository publication: '+r.status+'. Request recorded. Use /archive weekly-status with the same season and date. No capture, settlement or salary changes were requested.');
   }catch(e){
    if(e?.message==='weekly_publication_disabled')return reply('Weekly archive publication is not enabled. No request recorded.');
    if(e?.message==='weekly_publication_incomplete')return reply('That week has not been fully captured. No request recorded.');
    if(e?.message==='weekly_publication_destination_conflict')return reply('The repository destination differs from the stored job. No request recorded.');
    if(e?.message==='league_admin_required')return reply('Archive command access denied.');
    return reply('Weekly archive request could not be confirmed. Check status before retrying.');
   }
  }
  if(fields.length!==0&&(fields.length!==2||!validScope))return reply('Provide both season and Eastern due date (YYYY-MM-DD), or neither.');
  try{const s=weeklyArchiveSchedule(env,now),days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
   const title='**Weekly archive schedule**\n'+days[s.weekdayEt]+' '+String(s.hourEt).padStart(2,'0')+':'+String(s.minuteEt).padStart(2,'0')+' Eastern. Next date: '+s.nextDueDate+'.';
   const captureEnabled=s.enabled&&env.SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED==='true';
   const publicationEnabled=s.enabled&&env.SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED==='true'&&env.SEASON_ARCHIVE_DELIVERY_ENABLED==='true';
   if(!validScope&&!captureEnabled&&!publicationEnabled)return reply(title+'\nWeekly statistics archive is not commissioned. No export was triggered.');
   let selected;
   if(validScope)selected={leagueId,seasonId:season.value,dueDate:date.value};
   else{
    const active=(await db.prepare("SELECT season_id FROM seasons WHERE league_id=? AND status='active' ORDER BY season_id LIMIT 2").bind(leagueId).all()).results??[];
    if(active.length!==1)return reply(title+'\nActive season unavailable. No export was triggered.');
    selected={leagueId,seasonId:active[0].season_id,dueDate:s.latestDueDate};
   }
   const r=await readWeeklyArchiveStatus(db,selected);
   const progress=title+'\n'+(validScope?'Selected date: ':'Latest due date: ')+selected.dueDate+'. Draft captures: '+r.captured+'/'+r.planned+' ('+r.status+').';
   if(!publicationEnabled&&!validScope)return reply(progress+'\nRepository publication is not commissioned. No export was triggered.');
   const pub=await readWeeklyPublicationStatus(db,selected);
   return reply(progress+'\nRepository publication: '+pub.status+'. Verified scopes: '+pub.scopesVerified+'/'+r.planned+'. Files: '+pub.filesVerified+'.'+(publicationEnabled?'':' Publication is disabled.')+' No export was triggered.');
  }catch{return reply('Weekly archive schedule is unavailable.');}
 }
 const season=fields.find(f=>f.name==='season'),confirm=fields.find(f=>f.name==='confirm');
 if(!season||season.type!==3||!key(season.value)||fields.length!==(sub.name==='publish'?2:1)||sub.name==='publish'&&(!confirm||confirm.type!==5||confirm.value!==true))return reply('Enter a season ID and explicitly confirm publication if requested.');
 const a={leagueId,seasonId:season.value,revision:1,actorTmidNumber:admin.tmid_number};
 try{
  if(sub.name==='status'){
   const r=await read(db,a);
   return reply('**Season archive — '+a.seasonId+'**\nFinalized closing record: '+(r.closingRecordExists?'present':'not available')+'.\nDelivery request: '+(r.request?.status??'none')+'.'+(r.request?' Attempts: '+r.request.attempts+'.':'')+'\nThis command does not finalize a season.');
  }
  const r=await request(env,{...a,confirm:true},{now});
  return reply('**Season archive — '+a.seasonId+'**\nDelivery request: '+r.status+'. Use /archive status to check progress. No season finalization or salary changes were requested.');
 }catch(e){
  if(e?.message==='season_closing_record_missing')return reply('No finalized closing record exists for that season. No archive requested.');
  if(e?.message==='season_archive_delivery_disabled')return reply('Archive delivery is not enabled. No archive requested.');
  if(e?.message==='league_admin_required')return reply('Archive command access denied.');
  return reply('Archive request could not be confirmed. Check status before retrying.');
 }
}
