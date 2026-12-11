import {handleRecorderWhitelist,handleRecorderPresence} from "./recorder-room-presence.js";
import {handleRecorderInstance} from "./recorder-instance-http.js";
import {handleRecorderContext} from "./recorder-context-http.js";
import {handleRecorderDiscovery} from "./session-discovery.js";
import {handleRecorderAttribution} from "./submission-attribution.js";
import {handleRecorderReceiptStatus} from "./owned-receipt-status.js";
import {handleRecorderIntake} from "./recorder-intake-http.js";
const reply=(error,status)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
// Same exact data routes in production and commissioned sandbox. Pairing and
// operator-only paths remain with their existing routers and environment gates.
export async function dispatchRecorderData(request,url,env,leagueId,ctx){
 const path=url.pathname;
 let handler,method;
 if(path==="/v1/recorder/instance"){handler=handleRecorderInstance;method="GET";}
 else if(path==="/v1/recorder/whitelist"){handler=handleRecorderWhitelist;method="GET";}
 else if(path==="/v1/recorder/presence"){handler=handleRecorderPresence;method="POST";}
 else if(path==="/v1/recorder/sessions"){handler=handleRecorderDiscovery;method="GET";}
 else if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/context$/.test(path)){handler=handleRecorderContext;method="GET";}
 else if(/^\/v1\/recorder\/matches\/[A-Za-z0-9._:-]{1,120}\/attribution$/.test(path)){handler=handleRecorderAttribution;method="GET";}
 else if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/receipts\/[A-Za-z0-9._:-]{1,120}$/.test(path)){handler=handleRecorderReceiptStatus;method="GET";}
 else if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/recordings$/.test(path)){handler=handleRecorderIntake;method="POST";}
 else return null;
 if(request.method!==method)return reply("method_not_allowed",405);
 try{
  const response=await handler(request,url,env,leagueId,ctx);
  const headers=new Headers(response.headers);headers.set("Cache-Control","no-store");
  return new Response(response.body,{status:response.status,headers});
 }catch{return reply("recorder_service_unavailable",503);}
}
