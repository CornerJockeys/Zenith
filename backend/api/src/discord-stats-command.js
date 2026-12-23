import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID} from './discord-platform.js';
import {readPersonalStatisticsExport} from './personal-statistics-export.js';
import {formatPersonalStatisticsFile} from './personal-statistics-format.js';
const reply=content=>Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const actorId=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
const errors={
 invalid_personal_export_scope:'Invalid export scope. For matches, select division and stage; for scrims, select policy.',
 personal_export_access_required:'Your active Zenith membership could not be confirmed.',
 personal_export_scope_unavailable:'That season or division is unavailable.',
 personal_export_source_unavailable:'The selected statistics are not ready. Ask League Operations to refresh them.',
 personal_export_source_changed:'The statistics changed while preparing your export. Please retry.',
 personal_export_too_large:'This selection exceeds the attachment/export limit. Try a narrower scope or use My Zenith.'
};
export function personalStatsCommandEnabled(env){
 return env?.ZENITH_COMPETITION_ENVIRONMENT==='production'&&!env.TEST_CONTROL_DB&&!env.TEST_RECORDINGS_BUCKET&&
 env.ZENITH_PERSONAL_STAT_EXPORT_ENABLED==='true'&&env.ZENITH_STATS_EXPORT_COMMAND_ENABLED==='true'&&!!env.OPS_CONTROL_DB;
}
function exportOptions(options){
 if(!Array.isArray(options)||options.length!==1||options[0]?.type!==1||options[0].name!=='export'||!Array.isArray(options[0].options))return null;
 const fields=new Map();
 for(const field of options[0].options){
  if(field?.type!==3||!['season','data','format','division','stage','policy'].includes(field.name)||fields.has(field.name)||typeof field.value!=='string')return null;
  fields.set(field.name,field.value);
 }
 const seasonId=fields.get('season'),kind=fields.get('data'),format=fields.get('format'),division=fields.get('division'),stage=fields.get('stage'),policy=fields.get('policy');
 if(!key(seasonId)||!['csv','json'].includes(format))return null;
 if(kind==='match'&&fields.size===5&&key(division)&&['regular','playoffs','event'].includes(stage)&&!fields.has('policy'))return {format,scope:{seasonId,kind,division,stage}};
 if(kind==='scrim'&&fields.size===4&&['competitive','casual'].includes(policy)&&!fields.has('division')&&!fields.has('stage'))return {format,scope:{seasonId,kind,policy}};
 return null;
}
// Called only by the Worker after signature and timestamp validation. The
// deferred ephemeral original is the only permitted attachment destination.
export function handleDiscordStatsCommand(interaction,env,leagueId,ctx,{read=readPersonalStatisticsExport,fetchImpl=fetch}={}){
 const actor=interaction?.member?.user;
 if(interaction?.type!==2||interaction.data?.name!=='stats'||!DISCORD_APPLICATION_ID||interaction.application_id!==DISCORD_APPLICATION_ID||!LEAGUE_GUILD_ID||interaction.guild_id!==LEAGUE_GUILD_ID||
 !actorId(actor?.id)||actor.bot===true)return reply('Statistics export is available to active players in the Zenith league server.');
 if(!personalStatsCommandEnabled(env))return reply('Discord statistics exports are not enabled.');
 const selected=exportOptions(interaction.data.options);
 if(!selected)return reply(errors.invalid_personal_export_scope+' Select your season in My Zenith.');
 const token=interaction.token,limit=interaction.attachment_size_limit??2000000;
 if(!ctx?.waitUntil||typeof token!=='string'||!/^[A-Za-z0-9._-]{1,512}$/.test(token)||!Number.isSafeInteger(limit)||limit<1)return reply('Statistics export is unavailable in this interaction.');
 const db=env.OPS_CONTROL_DB;
 ctx.waitUntil((async()=>{
  let body,headers;
  try{
   const data=await read(db,{leagueId,actorDiscordId:actor.id,...selected.scope});
   const {blob,filename}=formatPersonalStatisticsFile(data,selected.format,limit);
   body=new FormData();
   body.append('payload_json',JSON.stringify({
    content:data.rows.length+' personal observations. '+(data.coverage.sourceCoverageComplete?'Current source coverage complete.':'Partial source coverage.')+' Not a complete season guarantee or validated performance.',
    allowed_mentions:{parse:[]},attachments:[{id:0,filename}]
   }));
   body.append('files[0]',blob,filename);
  }catch(e){
   headers={'Content-Type':'application/json'};
   body=JSON.stringify({content:Object.hasOwn(errors,e?.message)?errors[e.message]:'Your statistics export is temporarily unavailable.',allowed_mentions:{parse:[]},attachments:[]});
  }
  try{
   const response=await fetchImpl('https://discord.com/api/v10/webhooks/'+DISCORD_APPLICATION_ID+'/'+token+'/messages/@original',{
    method:'PATCH',headers,body,redirect:'error',signal:AbortSignal.timeout(8000)
   });
   if(!response.ok)console.warn('Discord personal statistics export update unconfirmed.');
  }catch{console.warn('Discord personal statistics export update unconfirmed.');}
 })());
 return Response.json({type:5,data:{flags:64}});
}
