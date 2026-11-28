export type RoomAccessProvider = "nadeo-club" | "nadeo-competition";
export type RoomAccessClassification = "development" | "casual" | "competitive";
export type RoomAccessCapability =
  | "room_create_readback"
  | "ordered_map_assignment"
  | "account_whitelist"
  | "racer_side_assignment"
  | "spectator_role_enforcement"
  | "native_ready_manager"
  | "independent_participation"
  | "independent_round_results"
  | "provider_close_readback";

export interface RoomAccessPolicyDraft {
  policyId: string;
  revision: number;
  leagueId: string;
  purpose: "scrim" | "league-match";
  classification: RoomAccessClassification;
  provider: RoomAccessProvider;
  clubId: number;
  racersPerSide: number;
  maxSpectators: number;
  admission: "account-whitelist" | "password-only";
  ready: "provider-ready-manager" | "manual";
  spectators: "deny" | "explicit-list";
}

export interface RoomAccessContext {
  leagueId: string;
  sessionId: string;
  scopeToken: string;
  planId: string;
  policyId: string;
  policyRevision: number;
  roomName: string;
  mapUids: readonly string[];
  racers: readonly { accountId: string; side: "A" | "B" }[];
  spectatorAccountIds: readonly string[];
}
export interface RoomAccessPreview {
  policyId: string;
  policyRevision: number;
  planId: string;
  scopeToken: string;
  provider: RoomAccessProvider;
  clubId: number;
  racerAccounts: { A: string[]; B: string[] };
  spectatorAccountIds: string[];
  orderedMapUids: string[];
  requiredCapabilities: RoomAccessCapability[];
  uncommissionedCapabilities: RoomAccessCapability[];
  issues: string[];
  providerWriteAllowed: false;
  joinAuthorized: false;
  competitiveCreditAllowed: false;
}

export declare function previewRoomAccess(policy: RoomAccessPolicyDraft, context: RoomAccessContext): RoomAccessPreview;
