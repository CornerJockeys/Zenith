import test from "node:test";
import assert from "node:assert/strict";
import {inventory} from "./inspect-discord-ownership.mjs";
const app="100000000000000001",bot="100000000000000002",guild="100000000000000003";
const token="synthetic-test-token";
test("GET only, fixed origin, command scope, no credential or user data in output",async()=>{
 const seen=[];
 const fetchImpl=async(url,opts)=>{
  assert.ok(url.startsWith("https://discord.com/api/v10/"));assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");assert.equal(opts.headers.Authorization,"Bot "+token);seen.push(url);
  const data=url.endsWith("/oauth2/applications/@me")?{id:app,bot:{id:bot},interactions_endpoint_url:"https://private.example/secret"}:url.endsWith("/users/@me")?{id:bot,bot:true,username:"private-user"}:url.endsWith("/guilds/"+guild)?{id:guild,name:"private guild"}:[{name:"player",type:1,id:"ignored",options:[{name:"show",type:1}]}];
  return new Response(JSON.stringify(data),{status:200});
 };
 const r=await inventory({owner:"worker",token,guildIds:[guild],configuredApplicationId:app,fetchImpl});
 assert.equal(r.identityVerified,true);assert.equal(r.configuredApplicationMatches,true);assert.equal(r.interactionEndpoint,"configured");
 assert.equal(seen.length,5);assert.equal(r.guilds[0].commandInventory.commands[0].options[0].name,"show");
 for(const s of [token,"private.example","private-user","private guild","ignored"])assert.ok(!JSON.stringify(r).includes(s));
});
test("unauthenticated identity fails closed without command reads",async()=>{
 let calls=0;const r=await inventory({owner:"ops",token,guildIds:[guild],fetchImpl:async()=>{calls++;return new Response("secret error",{status:401});}});
 assert.equal(calls,2);assert.equal(r.identityVerified,false);assert.equal(r.global,null);assert.ok(!JSON.stringify(r).includes("secret error"));
});
test("missing or invalid scope rejected before network",async()=>{
 await assert.rejects(inventory({owner:"scrim",token,guildIds:[],fetchImpl:()=>assert.fail("network")}));
 await assert.rejects(inventory({owner:"ops",token,guildIds:["bad"],fetchImpl:()=>assert.fail("network")}));
});
test("inaccessible guild never queried for command inventory",async()=>{
 const r=await inventory({owner:"scrim",token,guildIds:[guild],fetchImpl:async(url)=>{
 if(url.endsWith("/oauth2/applications/@me"))return Response.json({id:app});
 if(url.endsWith("/users/@me"))return Response.json({id:bot,bot:true});
 if(url.endsWith("/applications/"+app+"/commands"))return Response.json([]);
 if(url.endsWith("/guilds/"+guild))return new Response("",{status:403});
 assert.fail("unexpected request");
 }});
 assert.equal(r.guilds[0].accessible,false);assert.equal(r.guilds[0].commandInventory,null);assert.equal(r.interactionEndpoint,"unknown");
});
