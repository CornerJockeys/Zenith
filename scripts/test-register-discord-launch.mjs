import test from "node:test";
import assert from "node:assert/strict";
import {planLaunch,launchDefinition} from "./register-discord-launch.mjs";
const app="100000000000000001";
const existing={...launchDefinition,id:"100000000000000002",application_id:app};
test("creates only a missing chat-input command",()=>{
  assert.equal(planLaunch([{name:"launch",type:4},{name:"player",type:1}],app),"create");
  assert.equal(planLaunch([existing],app),"unchanged");
});
test("rejects conflicts and foreign ownership",()=>{
  for(const commands of [[{...existing,application_id:"other"}],[{...existing,options:[{}]}],
    [{...existing,description:"Other"}],[existing,existing],null])
    assert.throws(()=>planLaunch(commands,app));
});
