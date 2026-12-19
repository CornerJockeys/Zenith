import {describe,expect,it} from "vitest";
import {previewRoomAccess,type RoomAccessPolicyDraft,type RoomAccessContext} from "../src/room-access-preview.js";
const policy:RoomAccessPolicyDraft={policyId:"test-draft",revision:1,leagueId:"Zenith",purpose:"league-match",classification:"competitive",provider:"nadeo-competition",clubId:1,racersPerSide:2,maxSpectators:1,admission:"account-whitelist",ready:"provider-ready-manager",spectators:"explicit-list"};
const context:RoomAccessContext={leagueId:"Zenith",sessionId:"match-1",scopeToken:"3",planId:"match-1-room-1",policyId:policy.policyId,policyRevision:1,roomName:"A vs B",mapUids:["uid2","uid1"],racers:[{accountId:"account1",side:"A"},{accountId:"account2",side:"A"},{accountId:"account3",side:"B"},{accountId:"account4",side:"B"}],spectatorAccountIds:["staff1"]};
describe("room access preview",()=>{
 it("preserves explicit field and ordered maps without granting authority",()=>{
  const r=previewRoomAccess(policy,context);
  expect(r.racerAccounts).toEqual({A:["account1","account2"],B:["account3","account4"]});
  expect(r.orderedMapUids).toEqual(["uid2","uid1"]);
  expect(r.requiredCapabilities).toContain("native_ready_manager");
  expect(r.requiredCapabilities).toContain("independent_round_results");
  expect(r.uncommissionedCapabilities).toEqual(r.requiredCapabilities);
  expect(r).toMatchObject({providerWriteAllowed:false,joinAuthorized:false,competitiveCreditAllowed:false});
 });
 it("rejects cross-role identity duplication, stale scope or incomplete field",()=>{
  expect(()=>previewRoomAccess(policy,{...context,spectatorAccountIds:["ACCOUNT1"]})).toThrow("invalid_room_access_field");
  expect(()=>previewRoomAccess(policy,{...context,policyRevision:2})).toThrow("room_access_context_changed");
  expect(()=>previewRoomAccess(policy,{...context,scopeToken:"0"})).toThrow("room_access_context_changed");
  expect(()=>previewRoomAccess(policy,{...context,racers:context.racers.slice(1)})).toThrow("invalid_room_access_field");
 });
 it("does not treat a password-only Club room as official access",()=>{
  const r=previewRoomAccess({...policy,provider:"nadeo-club",admission:"password-only",ready:"manual"},context);
  expect(r.issues).toEqual(expect.arrayContaining(["official_account_whitelist_required","official_ready_manager_required","password_does_not_enforce_account_or_role_access"]));
  expect(r.providerWriteAllowed).toBe(false);
 });
 it("requires scrim hash scope and refuses implicit spectators",()=>{
  const p={...policy,purpose:"scrim" as const,classification:"development" as const,spectators:"deny" as const,maxSpectators:0,provider:"nadeo-club" as const,admission:"password-only" as const,ready:"manual" as const};
  expect(()=>previewRoomAccess(p,context)).toThrow("room_access_context_changed");
  expect(()=>previewRoomAccess(p,{...context,scopeToken:"a".repeat(64)})).toThrow("invalid_room_access_field");
  expect(previewRoomAccess(p,{...context,scopeToken:"a".repeat(64),spectatorAccountIds:[]}).competitiveCreditAllowed).toBe(false);
 });
});
