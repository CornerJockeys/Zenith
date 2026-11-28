import { describe, expect, it, vi } from "vitest";
import { NadeoRoomProvisioner } from "../src/nadeo-room-provisioner.js";
import type { RoomProvisioningPlan } from "../src/contracts.js";

const plan: RoomProvisioningPlan = {
  planId: "MLE:test",
  leagueId: "MLE",
  purpose: "league-match",
  clubId: 144574,
  roomName: "TMLS API TEST",
  maps: [
    { key: "A", uid: "uid-a" },
    { key: "B", uid: "uid-b" },
    { key: "C", uid: "uid-c" },
  ],
  settings: { S_UseTieBreak: false, S_WarmUpNb: 1 },
  region: "ca-central",
  maxPlayers: 16,
  script: "TrackMania/TM_Rounds_Online.Script.txt",
  scalable: false,
  password: true,
};

function client() {
  return {
    createClubRoom: vi.fn().mockResolvedValue({
      id: 1163159,
      activityId: 1163159,
      roomId: 466491,
      name: "TMLS API TEST",
      nadeo: true,
    }),
    getClubRoom: vi.fn().mockResolvedValue({ id: 1163159 }),
    joinClubRoom: vi
      .fn()
      .mockResolvedValueOnce({ joinLink: "", starting: true })
      .mockResolvedValueOnce({ joinLink: "join://room", starting: false }),
    getRoomPassword: vi.fn().mockResolvedValue("secret"),
    deactivateClubRoom: vi.fn().mockResolvedValue({ active: false }),
  };
}

describe("NadeoRoomProvisioner", () => {
  it("uses the activity ID as the API-facing room ID and preserves the internal room ID", async () => {
    const fake = client();
    const provisioner = new NadeoRoomProvisioner({
      client: fake as never,
      joinPollIntervalMs: 0,
      sleep: async () => undefined,
    });

    const room = await provisioner.provision(plan);

    expect(room).toEqual({
      provider: "nadeo-club",
      clubId: 144574,
      apiRoomId: "1163159",
      internalRoomId: "466491",
      name: "TMLS API TEST",
      joinLink: "join://room",
      password: "secret",
      source: "automatic",
    });
    expect(fake.getClubRoom).toHaveBeenCalledWith(144574, 1163159);
    expect(fake.joinClubRoom).toHaveBeenCalledTimes(2);
  });

  it("deactivates using persisted club and API room IDs", async () => {
    const fake = client();
    const provisioner = new NadeoRoomProvisioner({ client: fake as never });

    await provisioner.deactivate({
      provider: "nadeo-club",
      clubId: 144574,
      apiRoomId: "1163159",
      internalRoomId: "466491",
      name: "TMLS API TEST",
      source: "automatic",
    });

    expect(fake.deactivateClubRoom).toHaveBeenCalledWith(144574, 1163159);
  });

  it("rejects names longer than the Nadeo cap before making an API call", async () => {
    const fake = client();
    const provisioner = new NadeoRoomProvisioner({ client: fake as never });

    await expect(
      provisioner.provision({ ...plan, roomName: "123456789012345678901" }),
    ).rejects.toThrow("20-character limit");
    expect(fake.createClubRoom).not.toHaveBeenCalled();
  });

  it("allows provisioner policy to differ by purpose without changing provider behavior", async () => {
    const fake = client();
    const provisioner = new NadeoRoomProvisioner({
      client: fake as never,
      joinPollIntervalMs: 0,
      sleep: async () => undefined,
    });

    const scrimRoom = await provisioner.provision({ ...plan, purpose: "scrim", planId: "MLE:scrim:test" });
    expect(scrimRoom.provider).toBe("nadeo-club");
    expect(fake.createClubRoom).toHaveBeenCalledTimes(1);
  });
});

describe("provider recovery",()=>{
 it("checkpoints create identity before readback and resumes without another create",async()=>{
  const fake=client(),provider=new NadeoRoomProvisioner({client:fake as never,joinPollIntervalMs:0,sleep:async()=>undefined});
  let identity: Awaited<ReturnType<typeof provider.provision>>|undefined;
  fake.getClubRoom.mockRejectedValueOnce(new Error("readback timeout"));
  await expect(provider.provision(plan,async room=>{identity=room;expect(fake.getClubRoom).not.toHaveBeenCalled();})).rejects.toThrow("readback timeout");
  expect(identity).toMatchObject({apiRoomId:"1163159",internalRoomId:"466491"});
  expect(identity).not.toHaveProperty("password");
  await expect(provider.resume(plan,identity!)).resolves.toMatchObject({joinLink:"join://room"});
  expect(fake.createClubRoom).toHaveBeenCalledTimes(1);
 });
 it("does not read back if durable checkpoint fails",async()=>{
  const fake=client(),provider=new NadeoRoomProvisioner({client:fake as never});
  await expect(provider.provision(plan,async()=>{throw Error("checkpoint unavailable");})).rejects.toThrow("checkpoint unavailable");
  expect(fake.getClubRoom).not.toHaveBeenCalled();
 });
 it("rejects mismatched readback before join",async()=>{
  const fake=client(),provider=new NadeoRoomProvisioner({client:fake as never});
  fake.getClubRoom.mockResolvedValueOnce({id:999});
  await expect(provider.provision(plan)).rejects.toThrow("readback identity mismatch");
  expect(fake.joinClubRoom).not.toHaveBeenCalled();
 });
});

describe("confirmed teardown",()=>{
 const identity={provider:"nadeo-club",clubId:144574,apiRoomId:"1163159",internalRoomId:"466491",name:"TMLS API TEST",source:"automatic" as const};
 const activity=(active:boolean)=>({id:1163159,activityId:1163159,activityType:"room",clubId:144574,active});
 const setup=()=>{const fake={...client(),listClubActivities:vi.fn()};return {fake,provider:new NadeoRoomProvisioner({client:fake as never})};};
 it("requires explicit exact activity readback before and after write",async()=>{
  const {fake,provider}=setup();fake.listClubActivities.mockResolvedValueOnce({activityList:[activity(true)]}).mockResolvedValueOnce({activityList:[activity(false)]});
  await expect(provider.deactivateConfirmed(identity)).resolves.toBeUndefined();expect(fake.deactivateClubRoom).toHaveBeenCalledTimes(1);
 });
 it("does not equate an absent activity with a closed room",async()=>{
  const {fake,provider}=setup();fake.listClubActivities.mockResolvedValue({activityList:[]});
  await expect(provider.deactivateConfirmed(identity)).rejects.toThrow("state unconfirmed");expect(fake.deactivateClubRoom).not.toHaveBeenCalled();
 });
 it("does not repeat the write when already explicitly inactive",async()=>{
  const {fake,provider}=setup();fake.listClubActivities.mockResolvedValue({activityList:[activity(false)]});
  await provider.deactivateConfirmed(identity);expect(fake.deactivateClubRoom).not.toHaveBeenCalled();
 });
 it("fails closed on ambiguous activity identity or unsuccessful readback",async()=>{
  const {fake,provider}=setup();fake.listClubActivities.mockResolvedValueOnce({activityList:[activity(true),activity(false)]});
  await expect(provider.deactivateConfirmed(identity)).rejects.toThrow("state unconfirmed");expect(fake.deactivateClubRoom).not.toHaveBeenCalled();
  fake.listClubActivities.mockResolvedValue({activityList:[activity(true)]});
  await expect(provider.deactivateConfirmed(identity)).rejects.toThrow("readback unconfirmed");expect(fake.deactivateClubRoom).toHaveBeenCalledTimes(1);
 });
});
