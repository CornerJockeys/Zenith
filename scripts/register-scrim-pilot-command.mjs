// Update only /scrim in the league guild. Never bulk-replace command inventory.
import {readFile} from 'node:fs/promises';
const p=JSON.parse(await readFile(new URL('../config/leagues/Zenith/platform.json',import.meta.url),'utf8')).discord;
const app=String(p.applicationId??''),guild=String(p.leagueGuildId??p.franchiseSyncGuildId??p.playerRegistration?.logGuildId??'');
const token=process.env.DISCORD_BOT_TOKEN;
if(process.env.SCRIM_PILOT_REGISTER_APPROVED!=='true'||!/^\d{17,20}$/.test(app)||!/^\d{17,20}$/.test(guild)||!token)
 throw Error('Explicit pilot command registration configuration required');
const base='https://discord.com/api/v10/applications/'+app+'/guilds/'+guild+'/commands';
const headers={Authorization:'Bot '+token,'Content-Type':'application/json'};
async function call(url,method='GET',body){
 const r=await fetch(url,{method,headers,redirect:'error',signal:AbortSignal.timeout(15000),...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Error('Discord command request failed ('+r.status+')');
 return r.json();
}
const commands=await call(base);
if(!Array.isArray(commands))throw Error('Invalid command inventory');
const matches=commands.filter(c=>c.name==='scrim'&&c.type===1);
if(matches.length>1)throw Error('Ambiguous scrim command');
const definition={name:'scrim',description:'Manage your Zenith scrim pilot.',type:1,
 options:[...['join','leave','status','checkin','retry'].map(name=>({type:1,name,description:'Scrim '+name+'.'})),
  {type:1,name:'info',description:'View your scrim sides and maps.',options:[{type:3,name:'session',description:'Scrim ID',required:true,max_length:120}]},
  {type:1,name:'info',description:'Show your assigned scrim room.',options:[{type:3,name:'session',description:'Scrim ID from /scrim status',required:true,max_length:120}]},
  {type:1,name:'submit',description:'Submit an original scrim JSON recording.',options:[
   {type:3,name:'session',description:'Scrim ID from /scrim status',required:true,max_length:120},
   {type:11,name:'file',description:'Original JSON export, up to 5 MiB',required:true}]}]};
const saved=await call(matches.length?base+'/'+matches[0].id:base,matches.length?'PATCH':'POST',definition);
if(saved.name!=='scrim'||saved.type!==1||!saved.options?.some(x=>x.name==='submit'))throw Error('Discord registration not confirmed');
console.log('League guild /scrim command registered.');
