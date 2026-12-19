// Public player profile fields only; private identity stays in the registry.
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {parseTmid} from "./player-identity.js";
import {playerInteractionScope,safePlayerText} from "./discord-player-identity.js";

export async function searchDiscordPlayers(db,leagueId,query){
 const q=typeof query==="string"?query.trim():"";
 if(!q||q.length>100)return [];
 const pattern="%"+q.replace(/[\\%_]/g,"\\$&")+"%";
 const result=await db.prepare("SELECT tmid_number,tm_name FROM player_records WHERE league_id=? AND membership_status='active' AND (tm_name LIKE ? ESCAPE '\\' OR ('TM'||tmid_number) LIKE ? ESCAPE '\\') ORDER BY tmid_number LIMIT 25").bind(leagueId,pattern,pattern).all();
 return (result?.results??[]).filter(r=>Number.isSafeInteger(Number(r.tmid_number))&&Number(r.tmid_number)>0).map(r=>({name:("TM"+r.tmid_number+" · "+String(r.tm_name??"").replace(/[\r\n\t]/g," ")).slice(0,100),value:"TM"+r.tmid_number}));
}
export async function discordPlayerAutocomplete(interaction,env,leagueId){
 const options=interaction?.data?.options;
 const sub=Array.isArray(options)&&options.length===1?options[0]:null;
 const focused=sub?.options?.filter(x=>x.focused===true)??[];
 let choices=[];
 if(playerInteractionScope(interaction)&&/^\d{17,20}$/.test(interaction?.member?.user?.id??interaction?.user?.id??"")&&interaction?.data?.name==="player"&&sub?.type===1&&sub.name==="show"&&focused.length===1&&focused[0].name==="tmid"&&focused[0].type===3){
  try{choices=await searchDiscordPlayers(env.OPS_CONTROL_DB,leagueId,focused[0].value);}catch{}
 }
 return Response.json({type:8,data:{choices}});
}
// Current franchise membership, plus division only from an effective matching
// roster/policy revision. A designation is not competitive clearance.
export async function readDiscordPlayerRoster(db,leagueId,tmid,asOf=Math.floor(Date.now()/1000)){
 const number=parseTmid(tmid);
 if(!Number.isSafeInteger(number)||number<1)return {state:"unknown"};
 const read=async()=> (await db.prepare(
  "SELECT s.season_id,p.membership_status,p.tm_account_id,m.membership_id,m.franchise_key,f.display_name FROM player_records p JOIN seasons s ON s.league_id=p.league_id AND s.status='active' LEFT JOIN season_roster_memberships m ON m.league_id=p.league_id AND m.season_id=s.season_id AND m.tmid_number=p.tmid_number AND m.status='active' LEFT JOIN franchises f ON f.league_id=m.league_id AND f.franchise_key=m.franchise_key AND f.status='active' WHERE p.league_id=? AND p.tmid_number=? LIMIT 2"
 ).bind(leagueId,number).all()).results??[];
 const rows=await read();
 if(rows.length!==1||rows[0].membership_status!=="active")return {state:"unknown"};
 const row=rows[0];
 if(!row.membership_id)return {state:"unrostered"};
 if(!row.display_name)return {state:"unknown"};
 const result={state:"rostered",franchise:String(row.display_name),division:null};
 const [policy,roster]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,row.season_id,asOf),getSeasonDivisionRoster(db,leagueId,row.season_id,asOf)]);
 if(policy&&roster&&roster.policyRevision===policy.revision){
  const groups=roster.roster?.groups??[];
  const matches=groups.filter(g=>g.franchiseKey===row.franchise_key&&[...(g.players??[]),...(g.substitutePlayers??[])].some(p=>p.membershipId===row.membership_id&&p.tmidNumber===number&&p.accountId===row.tm_account_id));
  if(matches.length===1&&policy.policy?.divisions?.includes(matches[0].division))result.division=matches[0].division;
 }
 if(JSON.stringify(rows)!==JSON.stringify(await read()))return {state:"unknown"};
 const [policyAfter,rosterAfter]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,row.season_id,asOf),getSeasonDivisionRoster(db,leagueId,row.season_id,asOf)]);
 if(policyAfter?.revision!==policy?.revision||rosterAfter?.revision!==roster?.revision)result.division=null;
 return result;
}
export function formatDiscordPlayerRoster(roster){
 if(roster.state==="unrostered")return "\nFranchise: Not rostered in the active season";
 if(roster.state!=="rostered")return "\nFranchise / division: Unconfirmed";
 return "\nFranchise: **"+safePlayerText(roster.franchise)+"**\nDivision: "+(roster.division?"**"+safePlayerText(roster.division)+"**":"Unconfirmed");
}
