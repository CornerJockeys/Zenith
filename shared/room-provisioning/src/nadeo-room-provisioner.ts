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

  async provision(plan: RoomProvisioningPlan): Promise<ProvisionedRoom> {
    this.validatePlan(plan);

    const created = await this.options.client.createClubRoom(plan.clubId, this.toCreatePayload(plan));
    const apiRoomId = created.activityId || created.id;
    if (!apiRoomId) throw new Error("Nadeo room creation response did not include an API room/activity ID");

    // Read-back is intentional: it proves the API-facing activity ID is usable before we publish the room.
    await this.options.client.getClubRoom(plan.clubId, apiRoomId);

    let joinLink: string | undefined;
    for (let attempt = 0; attempt < this.attempts; attempt += 1) {
      const join = await this.options.client.joinClubRoom(plan.clubId, apiRoomId);
      if (join.joinLink) {
        joinLink = join.joinLink;
        break;
      }
      if (!join.starting) break;
      if (attempt < this.attempts - 1) await this.sleep(this.intervalMs);
    }

    const password = plan.password
      ? await this.options.client.getRoomPassword(plan.clubId, apiRoomId)
      : undefined;

    return {
      provider: "nadeo-club",
      apiRoomId: String(apiRoomId),
      internalRoomId: created.roomId ? String(created.roomId) : undefined,
      name: created.name || plan.roomName,
      joinLink,
      password,
      source: "automatic",
    };
  }

  async deactivate(room: ProvisionedRoom): Promise<void> {
    const clubId = Number((room as ProvisionedRoom & { clubId?: number }).clubId);
    if (!Number.isInteger(clubId) || clubId <= 0) {
      throw new Error("Provisioned room does not carry a valid clubId; pass club context through the provider adapter");
    }
    await this.options.client.deactivateClubRoom(clubId, Number(room.apiRoomId));
  }

  async deactivateInClub(clubId: number, room: ProvisionedRoom): Promise<void> {
    await this.options.client.deactivateClubRoom(clubId, Number(room.apiRoomId));
  }

  private toCreatePayload(plan: RoomProvisioningPlan): NadeoRoomCreatePayload {
    return {
      name: plan.roomName,
      region: plan.region,
      maxPlayersPerServer: plan.maxPlayers,
      script: plan.script,
      settings: Object.entries(plan.settings).map(([key, value]) => ({
        key,
        value: typeof value === "boolean" ? String(value) : String(value),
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
