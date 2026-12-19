import test from "node:test";
import assert from "node:assert/strict";
import { handleReplaySubmit } from "../backend/api/src/replay-manual-interactions.js";

const event=(guild,options=[])=>({
 guild_id:guild,channel_id:"123",id:"999",application_id:"123456789012345678",token:"x",
 member:{user:{id:"123456789012345678"}},data:{options:[{type:1,name:"submit",options}]}
});
test("manual submit refuses the staff Discord server",async()=>{
 const r=await handleReplaySubmit(event("1545701594312474645"),{},"Zenith",{waitUntil(){}});
 assert.equal(r.type,4);
 assert.match(r.data.content,/league server/);
});
test("manual submit rejects invalid parameters without contacting D1",async()=>{
 const r=await handleReplaySubmit(event("1551670368463495249",[
   {name:"match",value:"oops space"},{name:"team",value:"alpha"},{name:"file",value:"123"}
 ]),{},"Zenith",{waitUntil(){}});
 assert.equal(r.type,4);
 assert.match(r.data.content,/valid match/);
});
test("manual submit requires background task support",async()=>{
 const r=await handleReplaySubmit(event("1551670368463495249"),{},"Zenith",{});
 assert.equal(r.type,4);
});

test("manual replay status requires exact owner scope and needs no background task",async()=>{
 const e=event("1551670368463495249",[{name:"match",value:"m"},{name:"receipt",value:"r"}]);e.data.options[0].name="status";
 const r=await handleReplaySubmit(e,{},"Zenith",{});assert.equal(r.type,4);assert.equal(r.data.flags,64);assert.deepEqual(r.data.allowed_mentions,{parse:[]});
});
