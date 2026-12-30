import {getPlayerIdentityByDiscord} from "../player-identity.js";
import {getSchedulingAccess} from "../franchise-access.js";
import {getSeasonDivisionRoster} from "../season-competition-policy.js";

const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export function normalizePracticeSlots(slots){
 if(!Array.isArray(slots)||slots.length>336)throw Error("invalid_slots");
 const seen=new Set();
 return slots.map(s=>{
  if(!Number.isInteger(s?.slot)||s.slot<0||s.slot>=336||![1,2].includes(s.state)||seen.has(s.slot))throw Error("invalid_slots");
  seen.add(s.slot);return {slot:s.slot,state:s.state};
 }).sort((a,b)=>a.slot-b.slot);
}
export async function handlePracticeAvailability(request,url,db,leagueId,userId){
 const player=await getPlayerIdentityByDiscord(db,leagueId,userId);
 if(player?.membershipStatus!=="active")return reply({error:"active_player_required"},403);
 if(url.pathname.endsWith("/team")){
  if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
  const key=url.searchParams.get("franchiseKey");
  if(!key||key.length>100)return reply({error:"invalid_franchise"},400);
  const access=await getSchedulingAccess(db,leagueId,userId);
  const assignments=access.franchiseAssignments.filter(a=>a.franchiseKey===key);
  if(!assignments.some(a=>["gm","agm","captain"].includes(a.position)))return reply({error:"forbidden"},403);
  const wide=assignments.some(a=>["gm","agm"].includes(a.position));
  const rows=(await db.prepare(`SELECT DISTINCT m.tmid_number,a.slots_json,m.season_id
   FROM season_roster_memberships m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
   JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number
   LEFT JOIN player_practice_availability a ON a.league_id=m.league_id AND a.tmid_number=m.tmid_number
   WHERE m.league_id=? AND m.franchise_key=? AND m.role_key='player' AND m.status='active'
   AND m.joined_at<=? AND (m.left_at IS NULL OR m.left_at>?) AND p.membership_status='active'
   AND s.status IN ('planned','registration','active')`).bind(leagueId,key,Math.floor(Date.now()/1000),Math.floor(Date.now()/1000)).all()).results??[];
  let allowed=rows;
  if(!wide){
   const scopes=assignments.filter(a=>a.position==="captain"&&a.captainSeasonId&&a.captainDivision);
   if(!scopes.length)return reply({error:"forbidden"},403);
   const ids=new Set();
   for(const scope of scopes){
    const roster=await getSeasonDivisionRoster(db,leagueId,scope.captainSeasonId,Math.floor(Date.now()/1000));
    const group=roster?.roster.groups.find(g=>g.franchiseKey===key&&g.division===scope.captainDivision);
    for(const p of group?.players??[])ids.add(scope.captainSeasonId+":"+p.tmidNumber);
   }
   allowed=rows.filter(r=>ids.has(r.season_id+":"+r.tmid_number));
  }
  const members=new Map(allowed.map(r=>[Number(r.tmid_number),r.slots_json]));
  const counts=Array.from({length:336},()=>({available:0,preferred:0}));
  let submitted=0;
  for(const json of members.values())if(json!==null){submitted++;for(const slot of JSON.parse(json)){
   counts[slot.slot].available++;if(slot.state===2)counts[slot.slot].preferred++;
  }}
  return reply({roster:members.size,submitted,counts});
 }
 if(!url.pathname.endsWith("/mine"))return reply({error:"not_found"},404);
 const args=[leagueId,player.tmidNumber];
 const read=()=>db.prepare("SELECT revision,slots_json FROM player_practice_availability WHERE league_id=? AND tmid_number=?").bind(...args).first();
 const current=await read();
 if(request.method==="GET")return reply({revision:Number(current?.revision??0),slots:current?JSON.parse(current.slots_json):[]});
 if(request.method!=="PUT")return reply({error:"method_not_allowed"},405);
 let body,slots;
 try{const raw=await request.text();if(raw.length>8192)return reply({error:"payload_too_large"},413);
  body=JSON.parse(raw);slots=normalizePracticeSlots(body.slots);
 }catch{return reply({error:"invalid_availability"},400);}
 if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)return reply({error:"invalid_revision"},400);
 if(body.expectedRevision!==Number(current?.revision??0))return reply({error:"availability_revision_conflict"},409);
 const json=JSON.stringify(slots);
 if(current&&json===current.slots_json)return reply({revision:current.revision,slots});
 const now=Math.floor(Date.now()/1000);
 const result=await db.prepare(`INSERT INTO player_practice_availability(league_id,tmid_number,revision,slots_json,updated_at)
 SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=? AND membership_status='active')
 AND (?=0 OR EXISTS(SELECT 1 FROM player_practice_availability WHERE league_id=? AND tmid_number=? AND revision=?))
 ON CONFLICT(league_id,tmid_number) DO UPDATE SET revision=excluded.revision,slots_json=excluded.slots_json,updated_at=excluded.updated_at
 WHERE player_practice_availability.revision=?`).bind(...args,body.expectedRevision+1,json,now,...args,userId,body.expectedRevision,...args,body.expectedRevision,body.expectedRevision).run();
 if(Number(result.meta?.changes)!==1)return reply({error:"availability_revision_conflict"},409);
 return reply({revision:body.expectedRevision+1,slots});
}
