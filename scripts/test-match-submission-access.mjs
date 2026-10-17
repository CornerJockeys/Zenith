import test from "node:test";
import assert from "node:assert/strict";
import { authorizeReplaySubmission, createAuthorizedReplayReceipt } from "../backend/api/src/match-submission-access.js";

function fixture({onRoster=false,matchStatus="scheduled"}={}) {
 const calls=[];
 const db={calls,prepare(sql){return {bind(...args){calls.push({sql,args});return {
   async first(){
     if(sql.includes("FROM matches"))return {season_id:"s1",home_team_key:"home",away_team_key:"away",status:matchStatus};
     if(sql.includes("FROM league_admins"))return null;
     if(sql.includes("FROM season_roster_memberships"))return onRoster?{member:1}:null;
     if(sql.includes("FROM franchise_staff_assignments"))return null;
     if(sql.includes("FROM player_records"))return null;
     return null;
   },
   async all(){return {results:[]}},
   async run(){return {success:true}},
 }}}}};
 return db;
}
const params={leagueId:"Zenith",matchId:"m1",discordUserId:"123456789012345678",franchiseKey:"home"};
test("current roster member can submit for own match team",async()=>{
 const access=await authorizeReplaySubmission(fixture({onRoster:true}),params);
 assert.equal(access.ok,true);assert.equal(access.role,"roster_member");
});
test("unrelated team cannot claim a match submission even if rostered",async()=>{
 const access=await authorizeReplaySubmission(fixture({onRoster:true}),{...params,franchiseKey:"unrelated"});
 assert.equal(access.ok,false);assert.equal(access.reason,"franchise_not_in_match");
});
test("unaffiliated user cannot submit",async()=>{
 const access=await authorizeReplaySubmission(fixture(),params);
 assert.equal(access.ok,false);
});
test("cancelled match cannot receive submission",async()=>{
 const access=await authorizeReplaySubmission(fixture({onRoster:true,matchStatus:"cancelled"}),params);
 assert.equal(access.ok,false);
});
test("unauthorized submission never writes a receipt",async()=>{
 const db=fixture(); const response=await createAuthorizedReplayReceipt(db,{...params,filename:"race.json",
  originalGuildId:"1551670368463495249",originalChannelId:"1",originalMessageId:"2",originalAttachmentId:"3"});
 assert.equal(response.ok,false);
 assert.ok(db.calls.every(c=>!c.sql.includes("INSERT INTO match_replay_submissions")));
});
