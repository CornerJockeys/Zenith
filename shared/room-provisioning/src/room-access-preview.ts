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

const key = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(x);
const clean = (x: unknown, n: number): x is string => typeof x === "string" && x.length > 0 && x.length <= n && x === x.trim() && !/[\u0000-\u001f\u007f]/.test(x);
const integer = (x: unknown, min: number, max: number) => typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max;

// This is a design preview, not an authorization adapter. It deliberately
// accepts no caller-supplied "provider verified" or "policy approved" boolean.
export function previewRoomAccess(policy: RoomAccessPolicyDraft, context: RoomAccessContext): RoomAccessPreview {
  if (!policy || !context || !key(policy.policyId) || !key(policy.leagueId) || !integer(policy.revision, 1, 2147483647)
    || !["scrim", "league-match"].includes(policy.purpose) || !["development", "casual", "competitive"].includes(policy.classification)
    || !["nadeo-club", "nadeo-competition"].includes(policy.provider) || !integer(policy.clubId, 1, Number.MAX_SAFE_INTEGER)
    || !integer(policy.racersPerSide, 1, 32) || !integer(policy.maxSpectators, 0, 64)
    || !["account-whitelist", "password-only"].includes(policy.admission) || !["provider-ready-manager", "manual"].includes(policy.ready)
    || !["deny", "explicit-list"].includes(policy.spectators)
    || (policy.spectators === "deny" && policy.maxSpectators !== 0)) throw Error("invalid_room_access_policy");
  if (context.leagueId !== policy.leagueId || context.policyId !== policy.policyId || context.policyRevision !== policy.revision
    || !key(context.sessionId) || !key(context.planId)
    || typeof context.scopeToken !== "string") throw Error("room_access_context_changed");
  if (!(policy.purpose === "scrim" ? /^[a-f0-9]{64}$/.test(context.scopeToken) : /^[1-9]\d*$/.test(context.scopeToken))) throw Error("room_access_context_changed");
  if (!clean(context.roomName,20) || !Array.isArray(context.mapUids) || context.mapUids.length < 1 || context.mapUids.length > 32
    || context.mapUids.some(x => !clean(x,120)) || !Array.isArray(context.racers) || context.racers.length !== policy.racersPerSide * 2
    || context.racers.some(x => !x || !key(x.accountId) || !["A","B"].includes(x.side))
    || !Array.isArray(context.spectatorAccountIds) || context.spectatorAccountIds.length > policy.maxSpectators
    || context.spectatorAccountIds.some(x => !key(x))) throw Error("invalid_room_access_field");
  const A = context.racers.filter(x => x.side === "A").map(x => x.accountId);
  const B = context.racers.filter(x => x.side === "B").map(x => x.accountId);
  const all = [...A,...B,...context.spectatorAccountIds].map(x => x.toLowerCase());
  if (A.length !== policy.racersPerSide || B.length !== policy.racersPerSide || new Set(all).size !== all.length) throw Error("invalid_room_access_field");
  const requiredCapabilities: RoomAccessCapability[] = ["room_create_readback","ordered_map_assignment","provider_close_readback"];
  if (policy.admission === "account-whitelist") requiredCapabilities.push("account_whitelist","racer_side_assignment","spectator_role_enforcement");
  if (policy.ready === "provider-ready-manager") requiredCapabilities.push("native_ready_manager");
  const issues: string[] = ["policy_not_adopted","provider_contract_uncommissioned","canonical_lineup_authorization_required"];
  const official = policy.purpose === "league-match" || policy.classification === "competitive";
  if (official) {
    requiredCapabilities.push("independent_participation","independent_round_results");
    if (policy.classification !== "competitive") issues.push("league_match_competitive_classification_required");
    if (policy.admission !== "account-whitelist") issues.push("official_account_whitelist_required");
    if (policy.ready !== "provider-ready-manager") issues.push("official_ready_manager_required");
  }
  if (policy.admission === "password-only") issues.push("password_does_not_enforce_account_or_role_access");
  if (policy.provider === "nadeo-club" && (policy.admission === "account-whitelist" || policy.ready === "provider-ready-manager")) issues.push("club_native_controls_unproven");
  return {policyId:policy.policyId,policyRevision:policy.revision,planId:context.planId,scopeToken:context.scopeToken,provider:policy.provider,clubId:policy.clubId,
    racerAccounts:{A,B},spectatorAccountIds:[...context.spectatorAccountIds],orderedMapUids:[...context.mapUids],
    requiredCapabilities,uncommissionedCapabilities:[...requiredCapabilities],issues,providerWriteAllowed:false,joinAuthorized:false,competitiveCreditAllowed:false};
}
