import {createHash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";

const actions=["status","join","leave","retry","checkin"];
const additions=actions.map(action=>({type:1,name:"queue-"+action,description:"Isolated test queue: "+action+"."}));
const baseNames=["health","pair","register","validate"];
const sorted=x=>Array.isArray(x)?x.map(sorted):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
const canonical=x=>JSON.stringify(sorted(x));
const fingerprint=x=>createHash("sha256").update(canonical(x)).digest("hex");
const invariant=(v,msg)=>{if(!v)throw Error(msg);};
const commands=(a)=>{invariant(Array.isArray(a),"Invalid command inventory");return [...a].sort((x,y)=>String(x.id).localeCompare(String(y.id)));};
const names=a=>a.map(o=>o.name).sort();
const rootFields=({options,version,...rest})=>rest;
const optionFields=({name,type,description,options})=>({name,type,description,options:options??[]});
export function plan(snapshot){
 const roots=snapshot.league.filter(c=>c.name==="testing"&&c.type===1);
 invariant(roots.length===1,"Expected exactly one existing league testing root");
 const root=roots[0];
 invariant(root.application_id===DISCORD_APPLICATION_ID&&root.guild_id===LEAGUE_GUILD_ID&&/^\d{17,20}$/.test(root.id),"Unexpected testing command identity");
 invariant(Array.isArray(root.options)&&root.options.every(o=>o.type===1),"Unexpected testing subcommand schema");
 const current=names(root.options);
 invariant(canonical(current)===canonical(baseNames),"Existing testing subcommands differ; no patch attempted");
 const staff=snapshot.staff.filter(c=>c.name==="testing"&&c.type===1);
 invariant(staff.length===1&&canonical(names(staff[0].options??[]))===canonical(baseNames),"Unexpected staff testing schema");
 invariant(!snapshot.global.some(c=>c.name==="testing"),"Unexpected global testing command");
 return {id:root.id,options:[...root.options,...additions],fingerprint:fingerprint(snapshot)};
}
function verify(before,after,proposal){
 invariant(canonical(before.staff)===canonical(after.staff)&&canonical(before.global)===canonical(after.global),"Unexpected staff/global command drift");
 invariant(canonical(before.league.filter(c=>c.id!==proposal.id))===canonical(after.league.filter(c=>c.id!==proposal.id)),"Unexpected unrelated league command drift");
 const old=before.league.find(c=>c.id===proposal.id),root=after.league.find(c=>c.id===proposal.id);
 invariant(root&&canonical(rootFields(old))===canonical(rootFields(root)),"Testing root metadata drift");
 invariant(canonical(root.options.slice(0,old.options.length))===canonical(old.options),"Existing testing options changed");
 invariant(canonical(root.options.slice(old.options.length).map(optionFields))===canonical(additions.map(optionFields)),"New testing options not confirmed");
}
async function main(){
 const [mode="--dry-run",approved,...extra]=process.argv.slice(2);
 invariant(extra.length===0&&(mode==="--dry-run"&&!approved||mode==="--apply"&&/^[a-f0-9]{64}$/.test(approved??"")),"Usage: --dry-run | --apply APPROVED_FINGERPRINT");
 const token=process.env.ZENITH_DISCORD_INSPECT_TOKEN?.trim();
 invariant(token,"Provide bot token locally via ZENITH_DISCORD_INSPECT_TOKEN");
 const api=async(path,init={})=>{
  const r=await fetch("https://discord.com/api/v10"+path,{...init,redirect:"error",signal:AbortSignal.timeout(10000),headers:{Authorization:"Bot "+token,Accept:"application/json",...(init.body?{"Content-Type":"application/json"}:{})}});
  invariant(r.ok,"Discord API rejected "+(init.method??"GET")+" ("+r.status+")");
  return r.json();
 };
 const app=await api("/oauth2/applications/@me"),bot=await api("/users/@me");
 invariant(app.id===DISCORD_APPLICATION_ID&&bot.bot===true&&bot.id===DISCORD_APPLICATION_ID,"Unexpected Discord application or bot identity");
 invariant(typeof app.interactions_endpoint_url==="string"&&new URL(app.interactions_endpoint_url).hostname==="zenith-api.zenithtrackmania.workers.dev","Unexpected interaction endpoint");
 const prefix="/applications/"+DISCORD_APPLICATION_ID;
 const path=prefix+"/guilds/"+LEAGUE_GUILD_ID+"/commands";
 const inventory=async()=>({league:commands(await api(path)),staff:commands(await api(prefix+"/guilds/"+STAFF_GUILD_ID+"/commands")),global:commands(await api(prefix+"/commands"))});
 const before=await inventory(),proposal=plan(before);
 console.log(JSON.stringify({mode,leagueGuildId:LEAGUE_GUILD_ID,testingCommandId:proposal.id,existingOptions:names(before.league.find(c=>c.id===proposal.id).options),additions:names(additions),fingerprint:proposal.fingerprint},null,2));
 if(mode==="--dry-run")return;
 invariant(approved===proposal.fingerprint,"Inventory changed; rerun preview");
 const backup="/tmp/zenith-testing-commands-before-"+proposal.fingerprint+".json";
 await writeFile(backup,JSON.stringify(before,null,2),{mode:0o600,flag:"wx"});
 console.log("Rollback inventory saved:",backup);
 // No retries: an ambiguous PATCH outcome requires a fresh GET and operator review.
 await api(path+"/"+proposal.id,{method:"PATCH",body:JSON.stringify({options:proposal.options})});
 const after=await inventory();
 verify(before,after,proposal);
 console.log("Verified: only league /testing subcommands added; all other commands unchanged.");
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href)main().catch(e=>{console.error("Stopped:",e.message,"If applying, inspect current inventory before retrying.");process.exitCode=1;});
