import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {applicationAgeEligibility,projectRegistrationSnapshot,captureRegistrationExport,recoverRegistrationExportSnapshots,registrationExportCells,REGISTRATION_EXPORT_HEADERS} from "../backend/api/src/registration-sheet-export.js";
const schema=JSON.stringify([{questionKey:"experience",prompt:"Experience",inputType:"textarea",enabled:true},{questionKey:"ready",prompt:"Ready?",inputType:"yes_no",enabled:true},{questionKey:"hours",prompt:"Hours",inputType:"number",enabled:true},{questionKey:"extra",prompt:"Extra",inputType:"text",enabled:false}]);
const answers=JSON.stringify({experience:"I am RacingAlice, aka Alice TM. email Alice@example.com; @AliceTM; call +1 (555) 123-4567, https://trackmania.io/#/player/abc, <@123456789012345678>, TM21, 22222222-2222-4222-8222-222222222222. I enjoy maps.",ready:true,hours:15,extra:"not asked",unexpected:"do not export"});
const source={application_id:"source-private",league_id:"Zenith",season_id:"s1",discord_user_id:"123456789012345678",discord_name:"RacingAlice",tm_name:"Alice TM",tm_account_id:"22222222-2222-4222-8222-222222222222",tmio_link:"https://trackmania.io/#/player/abc",accepted_tmid_number:21,age_years:16,answers_json:answers,question_schema_json:schema,status:"submitted",submitted_at:100};
test("staff and export expose age bucket, never the exact age",()=>{
 for(const [age,expected] of [[0,"under_16"],[15,"under_16"],[16,"16_plus"],[120,"16_plus"],[null,"unknown"],[undefined,"unknown"],[121,"unknown"],["16","unknown"]])assert.equal(applicationAgeEligibility(age),expected);
});
test("projection exports substantive answers and strips known identities and obvious contact details",()=>{
 const result=projectRegistrationSnapshot(source);
 assert.equal(result.ageEligibility,"16_plus");
 assert.deepEqual(result.answers.map(x=>x.key),["experience","ready","hours"]);
 assert.equal(result.answers[1].value,true);assert.equal(result.answers[2].value,15);
 const json=JSON.stringify(result);
 assert.ok(json.includes("I enjoy maps."));
 for(const forbidden of ["RacingAlice","Alice TM","Alice@example.com","AliceTM","555","123456789012345678","trackmania.io","TM21",source.tm_account_id,"source-private","unexpected","not asked"])assert.ok(!json.includes(forbidden),forbidden);
 assert.throws(()=>projectRegistrationSnapshot({...source,season_id:null}),/not_submitted/);
 assert.throws(()=>projectRegistrationSnapshot({...source,submitted_at:null}),/not_submitted/);
});
function fixture(){
 const sql=new DatabaseSync(":memory:");
 for(const f of ["0001_ops_control.sql","0002_player_registry.sql","0003_ticketing.sql","0004_beta_operations.sql","0106_season_registration_applications.sql","0123_registration_sheet_export.sql"])sql.exec(readFileSync(new URL("../backend/api/migrations/"+f,import.meta.url),"utf8"));
 const db={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({results:sql.prepare(query).all(...args)}),run:async()=>({meta:{changes:sql.prepare(query).run(...args).changes}})}}}}};
 const insert=sql.prepare("INSERT INTO applications(application_id,league_id,season_id,discord_user_id,discord_name,tm_name,tm_account_id,tmio_link,age_years,answers_json,question_schema_json,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'draft',1,1)");
 const add=(id,season,discord=source.discord_user_id)=>insert.run(id,"Zenith",season,discord,source.discord_name,source.tm_name,source.tm_account_id,source.tmio_link,source.age_years,answers,schema);
 const raw=id=>sql.prepare("SELECT * FROM applications WHERE application_id=?").get(id);
 const exp=id=>sql.prepare("SELECT e.*,a.season_id FROM registration_sheet_exports e JOIN applications a ON a.application_id=e.application_id WHERE e.application_id=?").get(id);
 return {sql,db,add,raw,exp};
}
test("stable separate export identity, status updates, draft isolation and purge; retries are idempotent",async()=>{
 const {sql,db,add,raw,exp}=fixture();
 add("a","s1"); add("legacy",null,"99999999999999");
 assert.equal(exp("a"),undefined);
 sql.exec("UPDATE applications SET status='submitted',submitted_at=100 WHERE application_id IN('a','legacy')");
 assert.equal(exp("legacy"),undefined);
 assert.equal(exp("a").needs_capture,1);
 const first=raw("a");
 assert.equal(await captureRegistrationExport(db,first),true);
 const row=exp("a"),ref=row.export_ref,original=row.snapshot_json;
 assert.match(ref,/^[a-f0-9]{32}$/);assert.notEqual(ref,"a");
 assert.equal(await captureRegistrationExport(db,first),false);
 assert.equal(exp("a").revision,row.revision);
 sql.exec("UPDATE applications SET status='changes_requested' WHERE application_id='a'");
 assert.equal(exp("a").status,"changes_requested");
 sql.prepare("UPDATE applications SET answers_json=? WHERE application_id='a'").run(JSON.stringify({experience:"unsubmitted edit",ready:false,hours:99}));
 assert.equal(exp("a").snapshot_json,original);
 assert.equal(await recoverRegistrationExportSnapshots(db,"Zenith"),0);
 assert.equal(registrationExportCells(exp("a"))[2],"changes_requested");
 sql.exec("UPDATE applications SET status='submitted',submitted_at=101 WHERE application_id='a'");
 assert.equal(exp("a").export_ref,ref);assert.equal(exp("a").needs_capture,1);
 assert.equal(await captureRegistrationExport(db,first),false);
 assert.equal(await recoverRegistrationExportSnapshots(db,"Zenith"),1);
 assert.ok(exp("a").snapshot_json.includes("unsubmitted edit"));
 sql.exec("UPDATE applications SET status='declined' WHERE application_id='a'");
 assert.equal(registrationExportCells(exp("a"))[2],"declined");
 sql.exec("UPDATE applications SET answers_json=NULL,question_schema_json=NULL,age_years=NULL WHERE application_id='a'");
 const purged=exp("a");assert.equal(purged.snapshot_json,null);
 assert.deepEqual(registrationExportCells(purged),[ref,"s1","declined","unknown","","unavailable_or_purged"]);
 assert.equal(await captureRegistrationExport(db,first),false);
 assert.equal(REGISTRATION_EXPORT_HEADERS.length,6);
 sql.close();
});

import {createRegistrationSheetClient,syncRegistrationSheetRows,processRegistrationSheetExport} from "../backend/api/src/registration-sheet-transport.js";
test("sheet transport checks dedicated header, uses RAW, refuses foreign rows and retries by stable reference",async()=>{
 const {sql,db,add,raw,exp}=fixture();
 add("a","s1");sql.exec("UPDATE applications SET status='submitted',submitted_at=100 WHERE application_id='a'");
 await captureRegistrationExport(db,raw("a"));
 const row=exp("a"),cells=registrationExportCells(row),sheetId="synthetic_sheet_reference_0000";
 const grid=new Map([["A1:F1",REGISTRATION_EXPORT_HEADERS]]);
 let writes=0;
 const mock=async(url,init)=>{
  const u=new URL(url);assert.equal(u.hostname,"sheets.googleapis.com");assert.equal(init.redirect,"error");
  assert.equal(init.headers.Authorization,"Bearer synthetic-token");
  const target=decodeURIComponent(u.pathname.split("/values/")[1]);assert.ok(target.startsWith("'Zenith Registrations'!"));
  const range=target.split("!")[1];
  if(init.method==="PUT"){
   assert.equal(u.searchParams.get("valueInputOption"),"RAW");
   grid.set(range,JSON.parse(init.body).values[0]);writes++;
   return Response.json({});
  }
  assert.equal(u.searchParams.get("valueRenderOption"),"FORMULA");
  return Response.json(grid.has(range)?{values:[grid.get(range)]}:{});
 };
 const client=createRegistrationSheetClient(sheetId,"synthetic-token",mock);
 const range="A"+(row.row_id+1)+":F"+(row.row_id+1);
 assert.equal(await syncRegistrationSheetRows(db,"Zenith",client,{now:200}),1);
 assert.deepEqual(grid.get(range),cells);assert.equal(writes,1);
 assert.equal(await syncRegistrationSheetRows(db,"Zenith",client,{now:201}),0);
 sql.exec("UPDATE registration_sheet_exports SET delivered_revision=0 WHERE application_id='a'");
 assert.equal(await syncRegistrationSheetRows(db,"Zenith",client,{now:202}),1);
 assert.equal(writes,1);
 sql.exec("UPDATE applications SET status='accepted' WHERE application_id='a'");
 grid.set(range,["foreign ref","other"]);
 assert.equal(await syncRegistrationSheetRows(db,"Zenith",client,{now:203}),0);
 assert.notEqual(exp("a").revision,exp("a").delivered_revision);assert.equal(writes,1);
 grid.set(range,cells);
 assert.equal(await syncRegistrationSheetRows(db,"Zenith",client,{now:204}),1);
 assert.equal(grid.get(range)[2],"accepted");assert.equal(writes,2);
 sql.exec("UPDATE applications SET status='withdrawn' WHERE application_id='a'");
 grid.set("A1:F1",["unexpected"]);
 await assert.rejects(syncRegistrationSheetRows(db,"Zenith",client,{now:205}),/transport_unavailable/);
 assert.equal(writes,2);
 assert.deepEqual(await processRegistrationSheetExport({ZENITH_COMPETITION_ENVIRONMENT:"testing",REGISTRATION_SHEET_EXPORT_ENABLED:"true"},db,"Zenith",{fetcher:()=>{throw Error("network must not be touched")}}),{status:"disabled",delivered:0});
 assert.deepEqual(await processRegistrationSheetExport({ZENITH_COMPETITION_ENVIRONMENT:"production"},db,"Zenith",{fetcher:()=>{throw Error("network must not be touched")}}),{status:"disabled",delivered:0});
 sql.close();
});

import {generateKeyPairSync,verify} from "node:crypto";
test("service account exchange is signed and scoped; declined editable drafts do not escape",async()=>{
 const {sql,db,add,raw,exp}=fixture();
 add("a","s1");sql.exec("UPDATE applications SET status='submitted',submitted_at=100 WHERE application_id='a'");
 sql.exec("UPDATE applications SET status='changes_requested' WHERE application_id='a'");
 sql.prepare("UPDATE applications SET answers_json=? WHERE application_id='a'").run(JSON.stringify({experience:"unsubmitted private edit"}));
 sql.exec("UPDATE applications SET status='declined' WHERE application_id='a'");
 assert.equal(await recoverRegistrationExportSnapshots(db,"Zenith"),0);
 assert.equal(exp("a").snapshot_json,null);
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const service={type:"service_account",client_email:"synthetic@mock.iam.gserviceaccount.com",private_key:privateKey.export({type:"pkcs8",format:"pem"})};
 const sheetId="synthetic_sheet_reference_0000";
 const grid=new Map([["A1:F1",REGISTRATION_EXPORT_HEADERS]]);
 let tokenRequests=0;
 const fake=async(url,init)=>{
  const u=new URL(url);
  assert.equal(init.redirect,"error");
  if(u.hostname==="oauth2.googleapis.com"){
   tokenRequests++;
   const params=init.body;assert.equal(params.get("grant_type"),"urn:ietf:params:oauth:grant-type:jwt-bearer");
   const [header,claim,sig]=params.get("assertion").split(".");
   assert.ok(verify("RSA-SHA256",Buffer.from(header+"."+claim),publicKey,Buffer.from(sig,"base64url")));
   assert.deepEqual(JSON.parse(Buffer.from(header,"base64url")),{alg:"RS256",typ:"JWT"});
   const decoded=JSON.parse(Buffer.from(claim,"base64url"));
   assert.equal(decoded.scope,"https://www.googleapis.com/auth/spreadsheets");
   assert.equal(decoded.iss,service.client_email);assert.equal(decoded.aud,"https://oauth2.googleapis.com/token");assert.equal(decoded.exp-decoded.iat,600);
   return Response.json({access_token:"fake-access-token",token_type:"Bearer"});
  }
  assert.equal(u.hostname,"sheets.googleapis.com");assert.equal(init.headers.Authorization,"Bearer fake-access-token");
  const range=decodeURIComponent(u.pathname.split("/values/")[1]).split("!")[1];
  if(init.method==="PUT"){grid.set(range,JSON.parse(init.body).values[0]);return Response.json({})}
  return Response.json(grid.has(range)?{values:[grid.get(range)]}:{});
 };
 const result=await processRegistrationSheetExport({ZENITH_COMPETITION_ENVIRONMENT:"production",REGISTRATION_SHEET_EXPORT_ENABLED:"true",REGISTRATION_SHEET_ID:sheetId,REGISTRATION_SHEETS_SERVICE_ACCOUNT_JSON:JSON.stringify(service)},db,"Zenith",{fetcher:fake,now:200});
 assert.deepEqual(result,{status:"processed",delivered:1});assert.equal(tokenRequests,1);
 const value=grid.get("A"+(exp("a").row_id+1)+":F"+(exp("a").row_id+1));
 assert.equal(value[2],"declined");assert.equal(value[4],"");assert.ok(!JSON.stringify(value).includes("unsubmitted private edit"));
 sql.close();
});
