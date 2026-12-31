import test from "node:test";
import assert from "node:assert/strict";
import {planPlayerRegistrationRemoval as plan} from "./remove-discord-player-registration.mjs";
const app="1551850500184612884";
const root={id:"1551850500184612885",application_id:app,type:1,name:"player",options:[
  {type:1,name:"register",description:"Register"},
  {type:1,name:"show",description:"Show",options:[{type:3,name:"tmid",description:"TMID",autocomplete:true}]},
  {type:1,name:"nickname",description:"Nickname"},
  {type:1,name:"other",description:"Other"}]};
test("removes only register, preserving other options",()=>{
  const p=plan([root],app);
  assert.equal(p.changed,true);
  assert.deepEqual(p.after,root.options.slice(1));
  assert.equal(root.options.length,4);
  assert.equal(plan([{...root,options:p.after}],app).changed,false);
});
test("rejects ambiguous or wrong ownership",()=>{
  assert.throws(()=>plan([root,root],app));
  assert.throws(()=>plan([root],"other"));
  assert.throws(()=>plan([{...root,options:[]}],app));
});
