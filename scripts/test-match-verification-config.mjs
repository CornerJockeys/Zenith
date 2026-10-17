import test from "node:test";
import assert from "node:assert/strict";
import { resolveMatchVerificationSnapshot } from "../backend/api/src/match-verification-config.js";

function dbFixture(setting=false) {
  const calls=[];
  return {calls,prepare(sql){return {bind(...args){calls.push({sql,args});return {
    async first(){if(sql.includes("FROM matches"))return {match_id:"m1",season_id:"s1",division:null,home_team_key:"a",away_team_key:"b",stage:"regular",round_key:"w1",updated_at:123};return sql.includes("FROM league_settings")?null:null},
    async all(){if(sql.includes("FROM season_maps"))return {results:[{map_uid:"map1",slot_order:1,round_key:"w1"}]};return {results:setting?[{setting_key:"verification.enforce_skill_divisions",setting_json:"true"}]:[]}},
  }}};}}};
}
test("resolver leaves unknown requirements explicitly unconfigured",async()=>{
 const db=dbFixture();
 const snapshot=await resolveMatchVerificationSnapshot(db,"Zenith","m1");
 assert.equal(snapshot.rules.enforceSkillDivisions,false);
 assert.equal(snapshot.version,null);
 assert.equal(snapshot.players,null);
 assert.equal(snapshot.rules.formatKnown,false);
 assert.deepEqual(snapshot.maps.orderedUids,["map1"]);
 assert.equal(snapshot.resolution.historicalSnapshot,false);
});
test("optional division setting resolves from league configuration",async()=>{
 const snapshot=await resolveMatchVerificationSnapshot(dbFixture(true),"Zenith","m1");
 assert.equal(snapshot.rules.enforceSkillDivisions,true);
});
