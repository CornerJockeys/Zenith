import type { ProvisionedRoom, RoomProvisioningPlan, RoomProvisioner } from "./contracts.js";
import { NadeoLiveServicesClient } from "./nadeo-live-services-client.js";
export interface NadeoRoomProvisionerOptions {
    client: NadeoLiveServicesClient;
    joinPollIntervalMs?: number;
    joinPollAttempts?: number;
    sleep?: (ms: number) => Promise<void>;
}
export declare class NadeoRoomProvisioner implements RoomProvisioner {
    private readonly options;
    private readonly intervalMs;
    private readonly attempts;
    private readonly sleep;
    constructor(options: NadeoRoomProvisionerOptions);
    provision(plan: RoomProvisioningPlan, onCreated?: (room: ProvisionedRoom) => Promise<void>): Promise<ProvisionedRoom>;
    resume(plan: RoomProvisioningPlan, room: ProvisionedRoom): Promise<ProvisionedRoom>;
    deactivate(room: ProvisionedRoom): Promise<void>;
    readActivityState(room: ProvisionedRoom): Promise<"active" | "inactive" | "unknown">;
    deactivateConfirmed(room: ProvisionedRoom): Promise<void>;
    private toCreatePayload;
    private validatePlan;
}
