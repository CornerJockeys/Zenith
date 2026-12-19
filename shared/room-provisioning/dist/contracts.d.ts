export type RoomPurpose = "scrim" | "league-match";
export type RoomProvisioningSource = "automatic" | "fallback";
export interface RoomMapRef {
    key: string;
    uid: string;
}
export interface RoomProvisioningPlan {
    planId: string;
    leagueId: string;
    purpose: RoomPurpose;
    clubId: number;
    roomName: string;
    maps: RoomMapRef[];
    settings: Record<string, string | number | boolean>;
    region: string;
    maxPlayers: number;
    script: string;
    scalable: boolean;
    password: boolean;
}
export interface ProvisionedRoom {
    provider: string;
    clubId: number;
    apiRoomId: string;
    internalRoomId?: string;
    name: string;
    joinLink?: string;
    password?: string;
    source: RoomProvisioningSource;
}
export interface RoomProvisioner {
    provision(plan: RoomProvisioningPlan, onCreated?: (room: ProvisionedRoom) => Promise<void>): Promise<ProvisionedRoom>;
  resume?(plan: RoomProvisioningPlan, room: ProvisionedRoom): Promise<ProvisionedRoom>;
    deactivate(room: ProvisionedRoom): Promise<void>;
  readActivityState?(room: ProvisionedRoom): Promise<"active" | "inactive" | "unknown">;
  deactivateConfirmed?(room: ProvisionedRoom): Promise<void>;
}
