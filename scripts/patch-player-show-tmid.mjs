import {createHash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";

const addition={type:3,name:"tmid",description:"Search Trackmania name or TMID; choose user or TMID",required:false,max_length:100,autocomplete:true};
const guilds={league:LEAGUE_GUILD_ID,staff:STAFF_GUILD_ID};
const invariant=(value,message)=>{if(!value)throw Error(message);};
const sorted=x=>Array.isArray(x)?x.map(sorted):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
const canonical=x=>JSON.stringify(sorted(x));
const same=(a,b)=>canonical(a)===canonical(b);
const fingerprint=(scope,snapshot)=>createHash("sha256").update(canonical({scope,snapshot})).digest("hex");
const inventoryRows=x=>{invariant(Array.isArray(x),"Invalid inventory");return [...x].sort((a,b)=>String(a.id).localeCompare(String(b.id)));};
const rootFields=({options,version,...rest})=>rest;
const optionFields=({options,...rest})=>rest;

export function plan(snapshot,scope){
 const guild=guilds[scope];
 invariant(guild,"Invalid scope");
 invariant(!snapshot.global.some(c=>c.name==="player"),"Unexpected global player command; stop");
 const roots=snapshot[scope].filter(c=>c.name==="player"&&c.type===1);
 invariant(roots.length===1,"Expected exactly one existing player root");
 const root=roots[0];
 invariant(root.application_id===DISCORD_APPLICATION_ID&&root.guild_id===guild&&/^\d{17,20}$/.test(root.id),"Unexpected player command identity");
 const shows=(root.options??[]).filter(o=>o.name==="show"&&o.type===1);
 invariant(shows.length===1,"Expected one /player show subcommand");
 const show=shows[0],options=show.options??[];
 invariant(options.length===1&&options[0].name==="user"&&options[0].type===6&&options[0].required!==true,"Existing show options differ; no patch attempted");
 return {id:root.id,options:root.options.map(o=>o===show?{...show,options:[...options,addition]}:o),fingerprint:fingerprint(scope,snapshot)};
}
export function verify(before,after,scope,proposal){
 for(const other of ["league","staff","global"].filter(x=>x!==scope))invariant(same(before[other],after[other]),"Unrelated scope drift");
 invariant(same(before[scope].filter(c=>c.id!==proposal.id),after[scope].filter(c=>c.id!==proposal.id)),"Unrelated commands changed");
 const old=before[scope].find(c=>c.id===proposal.id),root=after[scope].find(c=>c.id===proposal.id);
 invariant(root&&same(rootFields(old),rootFields(root)),"Player root metadata changed");
 const oldShow=old.options.find(o=>o.name==="show"),show=root.options.find(o=>o.name==="show");
 invariant(show&&same(optionFields(oldShow),optionFields(show)),"Show metadata changed");
 invariant(same(old.options.filter(o=>o.name!=="show"),root.options.filter(o=>o.name!=="show")),"Other player subcommands changed");
 invariant(show.options?.length===2&&same(show.options[0],oldShow.options[0]),"Existing user selector changed");
 const t=show.options[1];
 invariant(t.type===addition.type&&t.name===addition.name&&t.description===addition.description&&t.required!==true&&t.max_length===100&&t.autocomplete===true,"TMID selector not confirmed");
}
function selfTest(){
 const scope="league";
 const root={type:1,name:"player",id:"123456789012345678",application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,version:"old",options:[{type:1,name:"register",options:[]},{type:1,name:"show",description:"Find player",options:[{type:6,name:"user",required:false}]}]};
 const snapshot={league:[root],staff:[],global:[]},proposal=plan(snapshot,scope);
 const after={...snapshot,league:[{...root,version:"new",options:proposal.options}]};
 verify(snapshot,after,scope,proposal);
 assert.throws(()=>plan(after,scope));
 assert.throws(()=>verify(snapshot,{...after,staff:[root]},scope,proposal));
 const changed=structuredClone(after);changed.league[0].options[0].name="other";
 assert.throws(()=>verify(snapshot,changed,scope,proposal));
 const other=structuredClone(snapshot);other.league[0].options[1].options[0].required=true;
 assert.throws(()=>plan(other,scope));
 console.log("PASS: scoped patch, preservation and fail-closed inventory checks");
}
async function main(){
 const [mode="--dry-run",scope="league",approved,...extra]=process.argv.slice(2);
 if(mode==="--self-test"&&process.argv.length===3){selfTest();return;}
 invariant(Object.hasOwn(guilds,scope)&&extra.length===0&&(mode==="--dry-run"&&!approved||mode==="--apply"&&/^[a-f0-9]{64}$/.test(approved??"")),"Usage: --dry-run league|staff | --apply league|staff FINGERPRINT | --self-test");
 const token=process.env.ZENITH_DISCORD_INSPECT_TOKEN?.trim();
 invariant(token,"Provide bot token locally via ZENITH_DISCORD_INSPECT_TOKEN");
 const api=async(path,init={})=>{
  const r=await fetch("https://discord.com/api/v10"+path,{...init,redirect:"error",signal:AbortSignal.timeout(10000),headers:{Authorization:"Bot "+token,Accept:"application/json",...(init.body?{"Content-Type":"application/json"}:{})}});
  invariant(r.ok,"Discord rejected "+(init.method??"GET")+" ("+r.status+")");
  return r.json();
 };
 const app=await api("/oauth2/applications/@me"),bot=await api("/users/@me");
 invariant(app.id===DISCORD_APPLICATION_ID&&bot.bot===true&&bot.id===DISCORD_APPLICATION_ID,"Unexpected application identity");
 invariant(typeof app.interactions_endpoint_url==="string"&&new URL(app.interactions_endpoint_url).hostname==="zenith-api.zenithtrackmania.workers.dev","Unexpected interaction endpoint");
 const prefix="/applications/"+DISCORD_APPLICATION_ID;
 const path=s=>prefix+"/guilds/"+guilds[s]+"/commands";
 const inventory=async()=>({league:inventoryRows(await api(path("league"))),staff:inventoryRows(await api(path("staff"))),global:inventoryRows(await api(prefix+"/commands"))});
 const before=await inventory(),proposal=plan(before,scope);
 console.log(JSON.stringify({mode,scope,guildId:guilds[scope],playerCommandId:proposal.id,addition:"/player show tmid (optional autocomplete)",fingerprint:proposal.fingerprint},null,2));
 if(mode==="--dry-run")return;
 invariant(approved===proposal.fingerprint,"Inventory changed; rerun preview");
 const backup="/tmp/zenith-player-commands-before-"+proposal.fingerprint+".json";
 await writeFile(backup,JSON.stringify(before,null,2),{mode:0o600,flag:"wx"});
 console.log("Rollback inventory saved:",backup);
 await api(path(scope)+"/"+proposal.id,{method:"PATCH",body:JSON.stringify({options:proposal.options})});
 verify(before,await inventory(),scope,proposal);
 console.log("Verified: only /player show TMID option added in "+scope+" guild; all other commands unchanged.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Stopped:",e.message,"Inspect current inventory before retrying an apply.");process.exitCode=1;});
