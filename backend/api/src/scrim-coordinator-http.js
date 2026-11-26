import {registerScrimSession,closeScrimSession} from "./scrim-session-coordinator.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleScrimCoordinator(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/internal\/scrim-intake\/([A-Za-z0-9._:-]{1,120})\/(register|close)$/);
 if(!route||request.method!=="POST")return reply({error:"not_found"},404);
 const expected=env.SCRIM_COORDINATOR_TOKEN;
 if(typeof expected!=="string"||expected.length<32||!env.OPS_CONTROL_DB)return reply({error:"coordinator_unavailable"},503);
 const supplied=request.headers.get("authorization")??"";
 const a=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(supplied));
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("Bearer "+expected));
 let diff=0;for(let i=0;i<32;i++)diff|=new Uint8Array(a)[i]^new Uint8Array(b)[i];
 if(diff)return reply({error:"unauthorized"},401);
 let body;
 try{
 const reader=request.body?.getReader();if(!reader)throw Error();
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw Error();}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(!body||typeof body!=="object"||Array.isArray(body))throw Error();
 }catch{return reply({error:"invalid_request"},400);}
 try{
 const result=route[2]==="register"?await registerScrimSession(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],seasonId:body.seasonId,queueKey:body.queueKey,policy:body.policy,participantTmids:body.participantTmids}):await closeScrimSession(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1]});
 return reply({status:"ok",...result});
 }catch(e){
 if(["invalid_scrim_identity","invalid_scrim_policy","invalid_scrim_participants"].includes(e.message))return reply({error:e.message},400);
 if(["scrim_registration_conflict","scrim_not_closable","scrim_participant_suspended"].includes(e.message))return reply({error:e.message},409);
 return reply({error:"coordinator_operation_failed"},503);
 }
}
