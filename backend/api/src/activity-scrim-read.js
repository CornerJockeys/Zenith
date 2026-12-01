import {readLiveScrimStatus} from "./activity-live-scrim-status.js";
import {readActivityMatchReceipts} from "./activity-match-receipts.js";
import {readOwnedReceiptStatus} from "./owned-receipt-status.js";
import {readActivityScrimContext,readActivityScrimReceipts} from "./activity-scrim-detail.js";
import {authenticateActivityRequest} from "./activity-auth.js";
import {LEAGUE_GUILD_ID} from "./discord-platform.js";
import {requireTmidForDiscord} from "./player-identity.js";
import {readPlayerScrimHistory} from "./scrim-player-history.js";
import {readPlayerScrimCard} from "./scrim-player-card.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const fail=(error,status)=>reply({status:"error",error},status);
// No bearer coordinator token, caller-provided identity, admin override or R2 URL.
export async function handleActivityScrimRead(request,url,env,leagueId){
 const live=url.pathname==="/api/activity/scrims/live";
 const history=url.pathname==="/api/activity/scrims/history";
 const card=url.pathname.match(/^\/api\/activity\/scrims\/([A-Za-z0-9._:-]{1,120})\/card$/);
 const detail=url.pathname.match(/^\/api\/activity\/scrims\/([A-Za-z0-9._:-]{1,120})\/(context|receipts)(?:\/([a-f0-9]{64}))?$/);
 const match=url.pathname.match(/^\/api\/activity\/matches\/([A-Za-z0-9._:-]{1,120})\/receipts(?:\/([A-Za-z0-9._:-]{1,120}))?$/);
 if(!live&&!history&&!card&&!detail&&!match)return null;
 if(detail&&detail[2]==="context"&&detail[3])return fail("invalid_scrim_read_scope",400);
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
  if(live){
   const snapshot=await readLiveScrimStatus(env,scope);
   const fresh=await requireTmidForDiscord(db,leagueId,auth.principal.userId);
   if(!fresh.ok||fresh.tmidNumber!==identity.tmidNumber)return fail("zenith_identity_required",403);
   return reply(snapshot);
  }
  if(match){
   if(!match[2])return reply(await readActivityMatchReceipts(db,{...scope,matchId:match[1]}));
   return reply(await readOwnedReceiptStatus(db,env.RECORDINGS_BUCKET,{...scope,sessionType:"matches",sessionId:match[1],receiptId:match[2]}));
  }
  if(history)return reply(await readPlayerScrimHistory(db,scope,{cursor}));
  if(card)return reply(await readPlayerScrimCard(db,env.RECORDINGS_BUCKET,{...scope,scrimId:card[1]}));
  const a={...scope,scrimId:detail[1]};
  if(detail[2]==="context")return reply(await readActivityScrimContext(db,a));
  if(!detail[3])return reply(await readActivityScrimReceipts(db,a));
  return reply(await readOwnedReceiptStatus(db,env.RECORDINGS_BUCKET,{...scope,sessionType:"scrims",sessionId:detail[1],receiptId:detail[3]}));
 }catch(e){
  if(["invalid_scrim_history_cursor","invalid_scrim_history_scope","invalid_scrim_card_scope","invalid_scrim_context_scope","invalid_receipt_status_scope","invalid_match_receipt_scope"].includes(e.message))return fail(e.message,400);
  if(e.message==="scrim_history_owner_required")return fail("zenith_identity_required",403);
  if(["scrim_card_not_found","scrim_context_not_found","receipt_not_found"].includes(e.message))return fail(e.message,404);
  if(e.message==="registered_player_required")return fail("zenith_identity_required",403);
  if(["scrim_history_context_changed","scrim_card_context_changed","scrim_context_changed","receipt_status_context_changed"].includes(e.message))return fail(e.message,409);
  return fail("scrim_read_unavailable",503);
 }
}
