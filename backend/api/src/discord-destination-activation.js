import {OPERATIONAL_DESTINATIONS,readOperationalDestination,resolveOperationalDestination} from "./discord-operational-routing.js";
import {deliverOperationalMessage} from "./discord-operational-delivery.js";
const fail=code=>{throw Error(code);};
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const prefix="discord.destination.active.";
const rev=x=>{if(x===null)return 0;try{const n=JSON.parse(x);return Number.isSafeInteger(n)&&n>0?n:null;}catch{return null;}};
const validActor=a=>typeof a?.leagueId==="string"&&a.leagueId.length>0&&Number.isSafeInteger(a.actorTmidNumber)&&a.actorTmidNumber>0;
const validKey=k=>OPERATIONAL_DESTINATIONS.includes(k);
const latest=(db,l,k)=>db.prepare("SELECT * FROM discord_destination_drafts WHERE league_id=? AND destination_key=? ORDER BY revision DESC LIMIT 1").bind(l,k).first();
async function snapshot(db,l,k){
 const row=await db.prepare("SELECT (SELECT setting_json FROM league_settings WHERE league_id=? AND setting_key=?) AS own,(SELECT setting_json FROM league_settings WHERE league_id=? AND setting_key=?) AS scheduling,(SELECT setting_json FROM league_settings WHERE league_id=? AND setting_key='discord.channel.scheduling') AS legacy").bind(l,prefix+k,l,prefix+"scheduling",l).first();
 return {own:row.own,scheduling:row.scheduling,legacy:row.legacy,scope:JSON.stringify([row.own,row.scheduling,row.legacy]),revision:rev(row.own)};
}
export async function readActiveDestination(db,l,k){
 if(!validKey(k))fail("invalid_destination_activation");
 const before=await snapshot(db,l,k),r=before.revision;
 const row=r>0?await db.prepare("SELECT mode,channel_id,channel_name FROM discord_destination_drafts WHERE league_id=? AND destination_key=? AND revision=?").bind(l,k,r).first():null;
 const effective=await readOperationalDestination(db,l,k),after=await snapshot(db,l,k);
 if(before.scope!==after.scope)fail("destination_revision_conflict");
 return {revision:r,mode:r===0?"inherit":row?.mode??"unknown",channelId:row?.channel_id??null,channelName:row?.channel_name??null,effectiveState:effective.state,effectiveChannelId:effective.channelId??null,effectiveReason:effective.reason??null,configScope:before.scope,routeScope:effective.scope??null};
}
export async function activateDestination(db,a,b,validate,recheck=async()=>true){
 if(!validActor(a)||!b||Object.keys(b).sort().join(",")!=="confirm,expectedActiveRevision,expectedConfigScope,expectedDraftRevision,key"||!validKey(b.key)||b.confirm!==true||!Number.isSafeInteger(b.expectedActiveRevision)||b.expectedActiveRevision<0||!Number.isSafeInteger(b.expectedDraftRevision)||b.expectedDraftRevision<=b.expectedActiveRevision||typeof b.expectedConfigScope!=="string"||b.expectedConfigScope.length>1024)fail("invalid_destination_activation");
 const l=a.leagueId,k=b.key,s=await snapshot(db,l,k),d=await latest(db,l,k);
 if(s.revision!==b.expectedActiveRevision||s.scope!==b.expectedConfigScope||d?.revision!==b.expectedDraftRevision)fail("destination_revision_conflict");
 let legacy=null;
 try{const v=JSON.parse(s.legacy??'""');if(snow(v))legacy=v;}catch{}
 if(d.legacy_channel_id!==legacy)fail("destination_revision_conflict");
 let target=null,applicationId=null;
 if(d.mode==="assigned"){target=d.channel_id;applicationId=d.application_id;if(!snow(target)||!snow(applicationId))fail("destination_validation_unavailable");}
 else if(d.mode==="inherit"){
  if(k==="scheduling"){
   if(s.legacy!==null){let v;try{v=JSON.parse(s.legacy);}catch{fail("destination_validation_unavailable");}if(v!==""&&!snow(v))fail("destination_validation_unavailable");target=v||null;}
  }else{
   const route=await readOperationalDestination(db,l,"scheduling");
   if(route.state==="unavailable")fail("destination_validation_unavailable");
   if(route.state==="candidate"){target=route.channelId;applicationId=route.applicationId;}
  }
 }else if(d.mode!=="disabled")fail("destination_validation_unavailable");
 if(target){const v=await validate(target);if(!snow(v?.applicationId)||(applicationId!==null&&v.applicationId!==applicationId))fail("destination_application_mismatch");}
 if(!await recheck())fail("league_admin_required");
 try{await db.prepare("INSERT INTO discord_destination_activations(activation_id,league_id,destination_key,previous_revision,revision,expected_active_json,expected_scheduling_json,expected_legacy_json,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),l,k,s.revision,d.revision,s.own,s.scheduling,s.legacy,a.actorTmidNumber,Math.floor(Date.now()/1000)).run();}
 catch(e){if(String(e?.message).includes("destination_revision_conflict"))fail("destination_revision_conflict");throw e;}
 return {activatedRevision:d.revision,active:await readActiveDestination(db,l,k)};
}
// Test the currently displayed active route only. No draft activation, domain
// event creation, automatic retry or configurable message text.
export async function testActiveDestination(env,db,a,b,recheck=async()=>true,{resolve=resolveOperationalDestination,post=fetch,now=Math.floor(Date.now()/1000)}={}){
 if((env?.ZENITH_COMPETITION_ENVIRONMENT??"production")!=="production")fail("destination_validation_unavailable");
 if(!validActor(a)||!b||Object.keys(b).sort().join(",")!=="confirm,expectedConfigScope,expectedRouteScope,key"||!validKey(b.key)||b.confirm!==true||typeof b.expectedConfigScope!=="string"||b.expectedConfigScope.length>1024||typeof b.expectedRouteScope!=="string"||b.expectedRouteScope.length>1024)fail("invalid_destination_activation");
 const l=a.leagueId,k=b.key,active=await readActiveDestination(db,l,k);
 if(active.configScope!==b.expectedConfigScope||active.routeScope!==b.expectedRouteScope)fail("destination_revision_conflict");
 if(active.effectiveState!=="candidate")fail("destination_validation_unavailable");
 if(!await recheck())fail("league_admin_required");
 const testId=crypto.randomUUID();
 const claim=await db.prepare("INSERT INTO discord_destination_test_attempts(test_id,league_id,destination_key,actor_tmid_number,route_scope,channel_id,requested_at,state) SELECT ?,?,?,?,?,?,?,'requested' WHERE NOT EXISTS(SELECT 1 FROM discord_destination_test_attempts WHERE league_id=? AND requested_at>?)").bind(testId,l,k,a.actorTmidNumber,active.routeScope,active.effectiveChannelId,now,l,now-60).run();
 if(!claim.meta?.changes)fail("destination_test_rate_limited");
 let state="uncertain";
 try{
  const pinned=async(...args)=>{
   const route=await resolve(...args);
   const current=await readActiveDestination(db,l,k);
   if(route.state!=="ready"||route.scope!==b.expectedRouteScope||current.configScope!==b.expectedConfigScope||!await recheck())return {state:"unavailable"};
   return route;
  };
  const outcome=await deliverOperationalMessage(env,db,l,k,"admin-test:"+testId,"Zenith channel configuration test. No action is required.",{resolve:pinned,post});
  if(["sent","failed","uncertain","skipped","retry"].includes(outcome.state))state=outcome.state;
 }catch{}
 try{const result=await db.prepare("UPDATE discord_destination_test_attempts SET state=?,completed_at=? WHERE test_id=? AND state='requested'").bind(state,now,testId).run();if(!result.meta?.changes)state="uncertain";}catch{state="uncertain";}
 return {testId,state,channelId:active.effectiveChannelId};
}
