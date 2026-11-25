// CF-Connecting-IP is supplied by Cloudflare at the external ingress.
const limits=Object.freeze({create:10,redeem:90,renew:30,revoke:30});
const windowSeconds=300;
export async function recorderAuthLimit(request,env,leagueId,route,now=Math.floor(Date.now()/1000)){
 const db=env.OPS_CONTROL_DB;
 const secret=String(env.TM_OPS_SESSION_SIGNING_SECRET??"").trim();
 const max=limits[route];
 if(!db||!secret||!max)return Response.json({error:"recorder_auth_unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
 const source=request.headers.get("CF-Connecting-IP")??"unknown";
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("recorder-rate:"+source));
 const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
 const start=Math.floor(now/windowSeconds)*windowSeconds;
 const row=await db.prepare("INSERT INTO recorder_auth_limits(league_id,route_key,source_hash,window_start,attempts) VALUES(?,?,?,?,1) ON CONFLICT(league_id,route_key,source_hash,window_start) DO UPDATE SET attempts=attempts+1 WHERE attempts<? RETURNING attempts").bind(leagueId,route,hash,start,max).first();
 if(!row)return Response.json({error:"recorder_auth_rate_limited"},{status:429,headers:{"Cache-Control":"no-store","Retry-After":String(start+windowSeconds-now)}});
 return null;
}
export async function pruneRecorderAuthLimits(db,now=Math.floor(Date.now()/1000)){
 if(!db)return;
 await db.prepare("DELETE FROM recorder_auth_limits WHERE window_start<?").bind(now-900).run();
}
