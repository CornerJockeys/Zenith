import type { ProvisionedRoom, RoomProvisioningPlan, RoomProvisioner } from "./contracts.js";
import { NadeoLiveServicesClient, type NadeoRoomCreatePayload } from "./nadeo-live-services-client.js";

export interface NadeoRoomProvisionerOptions {
  client: NadeoLiveServicesClient;
  joinPollIntervalMs?: number;
  joinPollAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class NadeoRoomProvisioner implements RoomProvisioner {
  private readonly intervalMs: number;
  private readonly attempts: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: NadeoRoomProvisionerOptions) {
    this.intervalMs = options.joinPollIntervalMs ?? 2_000;
    this.attempts = options.joinPollAttempts ?? 15;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async provision(plan: RoomProvisioningPlan, onCreated?: (room: ProvisionedRoom) => Promise<void>): Promise<ProvisionedRoom> {
    this.validatePlan(plan);
    const created = await this.options.client.createClubRoom(plan.clubId, this.toCreatePayload(plan));
    const apiRoomId = created?.activityId || created?.id;
    if (!Number.isSafeInteger(apiRoomId) || apiRoomId <= 0) throw new Error("Nadeo room creation response did not include an API room/activity ID");
    const identity: ProvisionedRoom = {
      provider: "nadeo-club", clubId: plan.clubId, apiRoomId: String(apiRoomId),
      internalRoomId: Number.isSafeInteger(created.roomId) && created.roomId > 0 ? String(created.roomId) : undefined,
      name: created.name || plan.roomName, source: "automatic",
    };
    // Persist the create receipt before any further provider operations.
    if (onCreated) await onCreated(identity);
    return this.resume(plan, identity);
  }
  async resume(plan: RoomProvisioningPlan, room: ProvisionedRoom): Promise<ProvisionedRoom> {
    this.validatePlan(plan);
    const apiRoomId = Number(room.apiRoomId);
    if (room.provider !== "nadeo-club" || room.clubId !== plan.clubId || !Number.isSafeInteger(apiRoomId) || apiRoomId <= 0 || String(apiRoomId) !== room.apiRoomId || room.source !== "automatic") throw new Error("Invalid persisted provider identity");
    const observed = await this.options.client.getClubRoom<{id?:number;activityId?:number;roomId?:number}>(plan.clubId, apiRoomId);
    if (!observed || (observed.activityId ?? observed.id) !== apiRoomId || (observed.roomId != null && room.internalRoomId != null && String(observed.roomId) !== room.internalRoomId)) throw new Error("Nadeo room readback identity mismatch");
    let joinLink: string | undefined;
    for (let attempt = 0; attempt < this.attempts; attempt += 1) {
      const join = await this.options.client.joinClubRoom(plan.clubId, apiRoomId);
      if (join.joinLink) { joinLink = join.joinLink; break; }
      if (!join.starting) break;
      if (attempt < this.attempts - 1) await this.sleep(this.intervalMs);
    }
    if (!joinLink) throw new Error("Nadeo room join readiness unconfirmed");
    const password = plan.password ? await this.options.client.getRoomPassword(plan.clubId, apiRoomId) : undefined;
    if (plan.password && !password) throw new Error("Nadeo room password unavailable");
    return {...room, joinLink, password};
  }

  async deactivate(room: ProvisionedRoom): Promise<void> {
    await this.options.client.deactivateClubRoom(room.clubId, Number(room.apiRoomId));
  }

  // A missing activity (including a truncated list) is not evidence of closure.
  async readActivityState(room: ProvisionedRoom): Promise<"active" | "inactive" | "unknown"> {
    const apiRoomId=Number(room.apiRoomId);
    if(room.provider!=="nadeo-club"||room.source!=="automatic"||!Number.isSafeInteger(room.clubId)||room.clubId<=0||!Number.isSafeInteger(apiRoomId)||apiRoomId<=0||String(apiRoomId)!==room.apiRoomId)throw Error("Invalid persisted provider identity");
    const response=await this.options.client.listClubActivities(room.clubId);
    if(!Array.isArray(response?.activityList))return "unknown";
    const matches=response.activityList.filter(a=>a?.id===apiRoomId||a?.activityId===apiRoomId);
    if(matches.length!==1)return "unknown";
    const a=matches[0]!;
    // Require both exact identity and explicit boolean state; do not use names.
    if(a.clubId!==room.clubId||a.id!==apiRoomId||a.activityType!=="room"||typeof a.active!=="boolean")return "unknown";
    return a.active?"active":"inactive";
  }

  async deactivateConfirmed(room: ProvisionedRoom): Promise<void> {
    const before=await this.readActivityState(room);
    if(before==="inactive")return;
    if(before!=="active")throw Error("Nadeo activity state unconfirmed");
    await this.deactivate(room);
    if(await this.readActivityState(room)!=="inactive")throw Error("Nadeo deactivation readback unconfirmed");
  }

  private toCreatePayload(plan: RoomProvisioningPlan): NadeoRoomCreatePayload {
    return {
      name: plan.roomName,
      region: plan.region,
      maxPlayersPerServer: plan.maxPlayers,
      script: plan.script,
      settings: Object.entries(plan.settings).map(([key, value]) => ({
        key,
        value: String(value),
        type: typeof value === "boolean" ? "boolean" : typeof value === "number" ? "integer" : "text",
      })),
      maps: plan.maps.map((map) => map.uid),
      scalable: plan.scalable ? 1 : 0,
      password: plan.password ? 1 : 0,
    };
  }

  private validatePlan(plan: RoomProvisioningPlan): void {
    if (!plan.planId.trim()) throw new Error("planId is required");
    if (!Number.isInteger(plan.clubId) || plan.clubId <= 0) throw new Error("clubId must be a positive integer");
    if (!plan.roomName.trim()) throw new Error("roomName is required");
    if (plan.roomName.length > 20) throw new Error("roomName exceeds the Nadeo 20-character limit");
    if (plan.maps.length === 0) throw new Error("at least one room map is required");
    if (plan.maps.some((map) => !map.uid.trim())) throw new Error("every room map requires a Nadeo UID");
  }
}
