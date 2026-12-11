import { LEAGUE_GUILD_ID } from "./discord-platform.js";
import { getLeagueSetting } from "./league-config.js";
const validId=v=>/^\d{10,25}$/.test(String(v??""));
const clock=()=>Date.now();
const production=env=>env?.ZENITH_COMPETITION_ENVIRONMENT==="production";
export async function observeCommunityMembership(db,leagueId,discordId,roleId,member,source="verification",at=clock()){
  if(!validId(discordId)||!validId(roleId)||typeof member!=="boolean")throw Error("invalid_community_observation");
  // Non-members never previously admitted need no durable record.
  const current=await db.prepare("SELECT is_member,last_verified_at,member_role_id FROM community_membership_observations WHERE league_id=? AND discord_user_id=?").bind(leagueId,discordId).first();
  if(!current&&!member)return;
  if(current&&Number(current.is_member)===Number(member)&&current.member_role_id===roleId&&at-current.last_verified_at<3600000)return;
  await db.prepare(`INSERT INTO community_membership_observations(league_id,discord_user_id,member_role_id,observation_source,is_member,first_member_observed_at,last_verified_at,last_changed_at)
    SELECT ?,?,?,?,?,?,?,? WHERE ?=1 OR EXISTS(SELECT 1 FROM community_membership_observations WHERE league_id=? AND discord_user_id=?)
    ON CONFLICT(league_id,discord_user_id) DO UPDATE SET member_role_id=excluded.member_role_id,
      observation_source=excluded.observation_source,is_member=excluded.is_member,last_verified_at=excluded.last_verified_at,
      last_changed_at=CASE WHEN is_member<>excluded.is_member THEN excluded.last_verified_at ELSE last_changed_at END
    WHERE excluded.last_verified_at>community_membership_observations.last_verified_at`)
    .bind(leagueId,discordId,roleId,source,Number(member),at,at,at,Number(member),leagueId,discordId).run();
}
export async function recordVerifiedCommunityMembership(env,db,leagueId,discordId,roleId,member,at){
  if(!production(env))return;
  // Logging failure must not replace fresh Discord authority or block registration.
  try{await observeCommunityMembership(db,leagueId,discordId,roleId,member,"verification",at);}
  catch{console.warn("community_membership_observation_failed");}
}
// A bounded operator-driven scan. Never infer departure from a partial listing.
// Known absent users are checked individually in a separate pass.
export async function reconcileCommunityMembershipPage(env,db,leagueId,{after="0",limit=100}={},fetchImpl=fetch){
  if(!production(env))return {ok:false,error:"production_community_scope_required"};
  const token=String(env.DISCORD_BOT_TOKEN??"").trim();
  const roleId=String(await getLeagueSetting(db,leagueId,"discord.role.league_member")??"").trim();
  if(!token||!validId(roleId)||!LEAGUE_GUILD_ID||!(after==="0"||validId(after))||!Number.isInteger(limit)||limit<1||limit>100)return {ok:false,error:"invalid_community_reconciliation_configuration"};
  const at=clock();
  let response,rows;
  try{
    response=await fetchImpl(`https://discord.com/api/v10/guilds/${LEAGUE_GUILD_ID}/members?limit=${limit}&after=${after}`,{headers:{Authorization:`Bot ${token}`}});
    if(!response.ok)return {ok:false,error:"discord_member_list_unavailable",status:response.status};
    rows=await response.json();
  }catch{return {ok:false,error:"discord_member_list_unavailable"};}
  if(!Array.isArray(rows)||rows.length>limit||rows.some(m=>!validId(m?.user?.id)||!Array.isArray(m.roles)||BigInt(m.user.id)<=BigInt(after)))return {ok:false,error:"invalid_discord_member_page"};
  let members=0;
  for(const m of rows){
    if(m.user.bot===true)continue;
    const member=m.pending!==true&&m.roles.map(String).includes(roleId);
    await observeCommunityMembership(db,leagueId,String(m.user.id),roleId,member,"reconciliation",at);
    if(member)members++;
  }
  const next=rows.reduce((max,m)=>BigInt(m.user.id)>BigInt(max)?String(m.user.id):max,after);
  return {ok:true,scanned:rows.length,members,complete:rows.length<limit,nextAfter:rows.length<limit?null:next};
}

// Check previously admitted members directly, including users no longer in guild.
// Bounded cursor; failures never mark a member absent.
export async function reconcileKnownCommunityMembersPage(env,db,leagueId,{after="0",limit=20}={},fetchImpl=fetch){
  if(!production(env))return {ok:false,error:"production_community_scope_required"};
  const token=String(env.DISCORD_BOT_TOKEN??"").trim();
  const roleId=String(await getLeagueSetting(db,leagueId,"discord.role.league_member")??"").trim();
  if(!token||!validId(roleId)||!(after==="0"||validId(after))||!Number.isInteger(limit)||limit<1||limit>20)return {ok:false,error:"invalid_community_reconciliation_configuration"};
  const rows=(await db.prepare("SELECT discord_user_id FROM community_membership_observations WHERE league_id=? AND discord_user_id>? ORDER BY discord_user_id LIMIT ?").bind(leagueId,after,limit).all()).results??[];
  let checked=0;
  for(const row of rows){
    const id=row.discord_user_id, at=clock();
    let member;
    try{
      const response=await fetchImpl(`https://discord.com/api/v10/guilds/${LEAGUE_GUILD_ID}/members/${id}`,{headers:{Authorization:`Bot ${token}`}});
      if(response.status===404){
        const error=await response.json();
        if(error?.code!==10007)return {ok:false,error:"discord_member_check_unavailable",checked,nextAfter:checked?rows[checked-1].discord_user_id:after};
        member=false;
      }else if(response.ok){
        const value=await response.json();
        if(!Array.isArray(value?.roles))return {ok:false,error:"invalid_discord_member",checked,nextAfter:checked?rows[checked-1].discord_user_id:after};
        member=value.pending!==true&&value.roles.map(String).includes(roleId);
      }else return {ok:false,error:"discord_member_check_unavailable",status:response.status,checked,nextAfter:checked?rows[checked-1].discord_user_id:after};
    }catch{return {ok:false,error:"discord_member_check_unavailable",checked,nextAfter:checked?rows[checked-1].discord_user_id:after};}
    await observeCommunityMembership(db,leagueId,id,roleId,member,"reconciliation",at);
    checked++;
  }
  return {ok:true,checked,complete:rows.length<limit,nextAfter:rows.length<limit?null:rows.at(-1).discord_user_id};
}
