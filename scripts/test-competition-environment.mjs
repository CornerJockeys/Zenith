import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {competitionEnvironment,isolatedTestBindings} from "../backend/api/src/competition-environment.js";

const prod={OPS_CONTROL_DB:{},RECORDINGS_BUCKET:{}};
const sandbox={ZENITH_COMPETITION_ENVIRONMENT:"testing",TEST_CONTROL_DB:{},TEST_RECORDINGS_BUCKET:{}};
test("production preserves existing bindings",()=>{
 assert.deepEqual(competitionEnvironment(prod),{mode:"production",db:prod.OPS_CONTROL_DB,bucket:prod.RECORDINGS_BUCKET});
});
test("test resources cannot fall back to production",()=>{
 for(const env of [{...prod,ZENITH_COMPETITION_ENVIRONMENT:"testing"},{...sandbox,TEST_CONTROL_DB:null},{...sandbox,TEST_RECORDINGS_BUCKET:null},{...sandbox,...prod},{...sandbox,OPS_CONTROL_DB:{}},{...sandbox,RECORDINGS_BUCKET:{}}])
 assert.throws(()=>competitionEnvironment(env),/isolated_test_storage_required/);
 assert.throws(()=>competitionEnvironment({ZENITH_COMPETITION_ENVIRONMENT:"typo"}),/invalid_competition_environment/);
});
test("test binding adapter strips unrelated credentials",()=>{
 const env=isolatedTestBindings({...sandbox,DISCORD_BOT_TOKEN:"sentinel",GITHUB_RUNTIME_TOKEN:"sentinel",ZENITH_BOT_SERVICE_TOKEN:"sentinel"});
 assert.equal(env.OPS_CONTROL_DB,sandbox.TEST_CONTROL_DB);
 assert.equal(env.RECORDINGS_BUCKET,sandbox.TEST_RECORDINGS_BUCKET);
 assert.deepEqual(Object.keys(env).sort(),["OPS_CONTROL_DB","RECORDINGS_BUCKET","ZENITH_COMPETITION_ENVIRONMENT"].sort());
 assert.throws(()=>isolatedTestBindings(prod),/test_environment_required/);
});
test("Wrangler uses physically distinct resources and disables test cron",()=>{
 const config=JSON.parse(readFileSync(new URL("../backend/api/wrangler.jsonc",import.meta.url),"utf8"));
 const t=config.env.testing;
 assert.equal(t.name,"zenith-api-test");
 assert.equal(t.vars.ZENITH_COMPETITION_ENVIRONMENT,"testing");
 assert.deepEqual(t.d1_databases.map(x=>x.binding),["TEST_CONTROL_DB"]);
 assert.deepEqual(t.r2_buckets.map(x=>x.binding),["TEST_RECORDINGS_BUCKET"]);
 assert.notEqual(t.d1_databases[0].database_id,config.d1_databases[0].database_id);
 assert.notEqual(t.r2_buckets[0].bucket_name,config.r2_buckets[0].bucket_name);
 assert.deepEqual(t.triggers.crons,[]);
 assert.deepEqual(t.routes,[]);
 assert.deepEqual(config.triggers.crons,["*/5 * * * *"]);
});
