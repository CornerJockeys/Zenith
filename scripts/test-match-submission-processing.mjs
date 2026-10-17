import test from "node:test";
import assert from "node:assert/strict";
import { processStructuredReplaySubmission } from "../backend/api/src/match-submission-processing.js";
import { publishVerifiedMatch } from "../backend/api/src/match-publication.js";

test("structured replay processing requires a pre-existing receipt",async()=>{
 const queries=[];
 const db={prepare(sql){queries.push(sql);return {bind(){return {async first(){return null}}}}}};
 await assert.rejects(processStructuredReplaySubmission(db,{leagueId:"zenith",matchId:"m",submissionId:"s",exportData:{maps:[]}}),/submission_receipt_not_found/);
 assert.equal(queries.length,1);
 assert.ok(queries[0].includes("SELECT"));
});
test("parser errors cannot write a parsed record",async()=>{
 const queries=[];
 const db={prepare(sql){queries.push(sql);return {bind(){return {async first(){return {submission_id:"s",status:"received"}}}}}}};
 await assert.rejects(processStructuredReplaySubmission(db,{leagueId:"zenith",matchId:"m",submissionId:"s",exportData:{maps:"invalid"}}),/invalid_match_export/);
 assert.equal(queries.length,1);
});
test("publication denies nonadmin before inspecting or writing match state",async()=>{
 const queries=[];
 const db={prepare(sql){queries.push(sql);return {bind(){return {async first(){return null}}}}}};
 await assert.rejects(publishVerifiedMatch(db,{leagueId:"zenith",matchId:"m",actorTmidNumber:42,expectedRevision:1}),/league_admin_required/);
 assert.deepEqual(queries.map(sql=>sql.trim().split(" ")[0]),["SELECT"]);
});
test("publication does not proceed without passing case",async()=>{
 let count=0;
 const db={prepare(sql){return {bind(){return {async first(){count++;return count===1?{allowed:1}:{case_id:"c",status:"blocked",revision:1}}}}}}};
 await assert.rejects(publishVerifiedMatch(db,{leagueId:"zenith",matchId:"m",actorTmidNumber:42,expectedRevision:1}),/passing_verification_case_required/);
 assert.equal(count,2);
});
