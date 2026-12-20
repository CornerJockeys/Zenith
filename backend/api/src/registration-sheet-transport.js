// Authenticated, explicit opt-in, dedicated managed tab. Never write from an application request.
import {REGISTRATION_EXPORT_HEADERS,registrationExportCells,recoverRegistrationExportSnapshots} from "./registration-sheet-export.js";
const GOOGLE_TOKEN="https://oauth2.googleapis.com/token";
const SCOPE="https://www.googleapis.com/auth/spreadsheets";
const TAB="Zenith Registrations";
const text=new TextEncoder();
const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const fail=()=>{throw Error("registration_sheet_transport_unavailable")};
function config(env){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env.REGISTRATION_SHEET_EXPORT_ENABLED!=="true")return null;
 const sheetId=String(env.REGISTRATION_SHEET_ID??"");
 if(!/^[A-Za-z0-9_-]{20,120}$/.test(sheetId))fail();
 let credential;
 try{credential=JSON.parse(env.REGISTRATION_SHEETS_SERVICE_ACCOUNT_JSON??"")}catch{fail()}
 if(!credential||credential.type!=="service_account"||typeof credential.client_email!=="string"||!/@[A-Za-z0-9.-]+\.gserviceaccount\.com$/.test(credential.client_email)||typeof credential.private_key!=="string")fail();
 return {sheetId,credential};
}
const safeFetch=(fetcher,url,options={})=>fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(8000)});
async function googleAccessToken(credential,fetcher,now){
 const header=base64url(text.encode(JSON.stringify({alg:"RS256",typ:"JWT"})));
 const claim=base64url(text.encode(JSON.stringify({iss:credential.client_email,scope:SCOPE,aud:GOOGLE_TOKEN,iat:now,exp:now+600})));
 const pem=credential.private_key.replace(/^-----BEGIN PRIVATE KEY-----\s*|\s*-----END PRIVATE KEY-----\s*$/g,"").replace(/\s/g,"");
 let key;
 try{key=await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"])}catch{fail()}
 const data=header+"."+claim;
 const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,text.encode(data));
 const resp=await safeFetch(fetcher,GOOGLE_TOKEN,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:data+"."+base64url(new Uint8Array(sig))})});
 if(!resp.ok)fail();
 const result=await resp.json();
 if(typeof result.access_token!=="string"||!result.access_token||String(result.token_type).toLowerCase()!=="bearer")fail();
 return result.access_token;
}
export function createRegistrationSheetClient(sheetId,accessToken,fetcher=fetch){
 if(!/^[A-Za-z0-9_-]{20,120}$/.test(sheetId)||typeof accessToken!=="string"||!accessToken)fail();
 const url=range=>"https://sheets.googleapis.com/v4/spreadsheets/"+encodeURIComponent(sheetId)+"/values/"+encodeURIComponent("'"+TAB+"'!"+range);
 const get=async range=>{
  const r=await safeFetch(fetcher,url(range)+"?valueRenderOption=FORMULA",{headers:{Authorization:"Bearer "+accessToken}});
  if(!r.ok)fail();
  const body=await r.json();
  if(body.values!==undefined&&!Array.isArray(body.values))fail();
  return body.values??[];
 };
 const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
 return {
  async verifyHeader(){const h=await get("A1:F1");if(h.length!==1||!equal(h[0],REGISTRATION_EXPORT_HEADERS))fail()},
  async writeRow(rowId,cells){
   if(!Number.isSafeInteger(rowId)||rowId<1||rowId>100000||!Array.isArray(cells)||cells.length!==REGISTRATION_EXPORT_HEADERS.length||!/^[a-f0-9]{32}$/.test(cells[0]))fail();
   const range="A"+(rowId+1)+":F"+(rowId+1);
   const existing=await get(range);
   if(existing.length>1||existing.length===1&&(!Array.isArray(existing[0])||existing[0].some(v=>v!==""&&v!=null)&&existing[0][0]!==cells[0]))fail();
   if(existing.length===1&&equal(existing[0],cells))return; // Recover ambiguous prior delivery without appending.
   const r=await safeFetch(fetcher,url(range)+"?valueInputOption=RAW",{method:"PUT",headers:{Authorization:"Bearer "+accessToken,"Content-Type":"application/json"},body:JSON.stringify({majorDimension:"ROWS",values:[cells]})});
   if(!r.ok)fail();
   const verified=await get(range);
   if(verified.length!==1||!equal(verified[0],cells))fail();
  }
 };
}
export async function syncRegistrationSheetRows(db,leagueId,client,{now=Math.floor(Date.now()/1000),limit=4}={}){
 if(!Number.isSafeInteger(now)||!Number.isInteger(limit)||limit<1||limit>4)fail();
 await client.verifyHeader();
 const rows=await db.prepare("SELECT e.*,a.season_id FROM registration_sheet_exports e JOIN applications a ON a.application_id=e.application_id AND a.league_id=e.league_id WHERE e.league_id=? AND e.delivered_revision<e.revision AND e.lease_until<=? ORDER BY CASE WHEN e.snapshot_json IS NULL AND e.needs_capture=0 THEN 0 ELSE 1 END,e.row_id LIMIT ?").bind(leagueId,now,limit).all();
 let delivered=0;
 for(const row of rows.results??[]){
  const token=crypto.randomUUID();
  const claim=await db.prepare("UPDATE registration_sheet_exports SET lease_token=?,lease_until=? WHERE league_id=? AND row_id=? AND revision=? AND delivered_revision<revision AND lease_until<=?").bind(token,now+180,leagueId,row.row_id,row.revision,now).run();
  if(Number(claim.meta?.changes??0)!==1)continue;
  try{
   await client.writeRow(row.row_id,registrationExportCells(row));
   const done=await db.prepare("UPDATE registration_sheet_exports SET delivered_revision=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND row_id=? AND lease_token=? AND revision>=?").bind(row.revision,leagueId,row.row_id,token,row.revision).run();
   if(Number(done.meta?.changes??0)===1)delivered++;
  }catch{
   // No response bodies, identifiers or redacted content in logs. Retry same reference/row.
   console.warn("registration_sheet_delivery_pending");
   await db.prepare("UPDATE registration_sheet_exports SET lease_token=NULL,lease_until=0 WHERE league_id=? AND row_id=? AND lease_token=?").bind(leagueId,row.row_id,token).run();
   break; // Stop on wrong tab/row, permission failure or quota problem; do not overwrite any other rows.
  }
 }
 return delivered;
}
export async function processRegistrationSheetExport(env,db,leagueId,{fetcher=fetch,now=Math.floor(Date.now()/1000)}={}){
 try{
  const c=config(env);
  if(!c||!db)return {status:"disabled",delivered:0};
  await recoverRegistrationExportSnapshots(db,leagueId);
  const accessToken=await googleAccessToken(c.credential,fetcher,now);
  const delivered=await syncRegistrationSheetRows(db,leagueId,createRegistrationSheetClient(c.sheetId,accessToken,fetcher),{now});
  return {status:"processed",delivered};
 }catch{console.warn("registration_sheet_export_unavailable");return {status:"unavailable",delivered:0}}
}
