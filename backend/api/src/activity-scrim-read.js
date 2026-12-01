import {authenticateActivityRequest} from "./activity-auth.js";
import {LEAGUE_GUILD_ID} from "./discord-platform.js";
import {requireTmidForDiscord} from "./player-identity.js";
import {readPlayerScrimHistory} from "./scrim-player-history.js";
import {readPlayerScrimCard} from "./scrim-player-card.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const fail=(error,status)=>reply({status:"error",error},status);
// No bearer coordinator token, caller-provided identity, admin override or R2 URL.
export async function handleActivityScrimRead(request,url,env,leagueId){
 const history=url.pathname==="/api/activity/scrims/history";
 const card=url.pathname.match(/^\/api\/activity\/scrims\/([A-Za-z0-9._:-]{1,120})\/card$/);
 if(!history&&!card)return null;
 if((env.ZENITH_COMPETITION_ENVIRONMENT??"production")!=="production")return fail("not_found",404);
 if(request.method!=="GET")return fail("method_not_allowed",405);
 const cursor=request.headers.get("X-Zenith-History-Cursor");
 if(url.search||(!history&&cursor!==null)||cursor!==null&&!/^[A-Za-z0-9_-]{1,512}$/.test(cursor))return fail("invalid_scrim_read_scope",400);
 try{
  const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
  if(!auth.ok)return auth.response;
  if(!LEAGUE_GUILD_ID||auth.principal.guildId!==LEAGUE_GUILD_ID)return fail("activity_guild_not_allowed",403);
  const db=env.OPS_CONTROL_DB;if(!db)return fail("scrim_read_unavailable",503);
  const identity=await requireTmidForDiscord(db,leagueId,auth.principal.userId);
  if(!identity.ok)return fail("zenith_identity_required",403);
  const scope={leagueId,tmidNumber:identity.tmidNumber,discordUserId:auth.principal.userId,environment:"production"};
  return reply(history?await readPlayerScrimHistory(db,scope,{cursor}):await readPlayerScrimCard(db,env.RECORDINGS_BUCKET,{...scope,scrimId:card[1]}));
 }catch(e){
  if(["invalid_scrim_history_cursor","invalid_scrim_history_scope","invalid_scrim_card_scope"].includes(e.message))return fail(e.message,400);
  if(e.message==="scrim_history_owner_required")return fail("zenith_identity_required",403);
  if(e.message==="scrim_card_not_found")return fail("scrim_card_not_found",404);
  if(["scrim_history_context_changed","scrim_card_context_changed"].includes(e.message))return fail(e.message,409);
  return fail("scrim_read_unavailable",503);
 }
}
