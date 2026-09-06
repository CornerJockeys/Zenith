import type {
  LeagueMatchDescriptor,
  LeagueRoomPlan,
  LeagueRoomPlanningPolicy,
  LeagueRoomPlanReview,
} from "./league-room-planning.js";

function normalizeToken(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

export function buildLeagueRoomName(
  match: LeagueMatchDescriptor,
  policy: LeagueRoomPlanningPolicy,
): string {
  const tokens = [
    normalizeToken(match.homeTeamKey),
    policy.naming.versusToken,
    normalizeToken(match.awayTeamKey),
  ];

  if (policy.naming.includeRound) {
    tokens.push(normalizeToken(match.roundKey));
  }

  if (policy.naming.includeDivision && match.divisionKey) {
    tokens.push(normalizeToken(match.divisionKey));
  }

  return tokens.join(policy.naming.separator);
}

export function planLeagueRooms(
  matches: LeagueMatchDescriptor[],
  policy: LeagueRoomPlanningPolicy,
): LeagueRoomPlanReview {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seenMatchIds = new Set<string>();
  const seenRoomNames = new Set<string>();
  const plans: LeagueRoomPlan[] = [];

  for (const match of matches) {
    if (seenMatchIds.has(match.matchId)) {
      errors.push(`Duplicate matchId: ${match.matchId}`);
      continue;
    }
    seenMatchIds.add(match.matchId);

    if (match.mapKeys.length === 0) {
      errors.push(`${match.matchId}: no maps resolved`);
      continue;
    }

    if (!match.homeTeamKey || !match.awayTeamKey) {
      errors.push(`${match.matchId}: both teams must be resolved before room planning`);
      continue;
    }

    const homeTeam = normalizeToken(match.homeTeamKey);
    const awayTeam = normalizeToken(match.awayTeamKey);
    if (homeTeam.length > 4 || awayTeam.length > 4) {
      errors.push(`${match.matchId}: team room codes must be at most 4 characters`);
      continue;
    }

    const roundKey = normalizeToken(match.roundKey);
    if (
      policy.naming.allowedRoundKeys
      && !policy.naming.allowedRoundKeys.map(normalizeToken).includes(roundKey)
    ) {
      errors.push(`${match.matchId}: round ${roundKey} is not allowed by room naming policy`);
      continue;
    }

    const roomName = buildLeagueRoomName(match, policy);

    if (roomName.length > policy.naming.maxLength) {
      errors.push(
        `${match.matchId}: generated room name ${JSON.stringify(roomName)} is ${roomName.length} characters; limit is ${policy.naming.maxLength}`,
      );
      continue;
    }

    if (seenRoomNames.has(roomName)) {
      warnings.push(`${match.matchId}: duplicate generated room name ${JSON.stringify(roomName)}`);
    }
    seenRoomNames.add(roomName);

    plans.push({
      planId: `${match.leagueId}:${match.matchId}`,
      matchId: match.matchId,
      leagueId: match.leagueId,
      stage: match.stage,
      roundKey: match.roundKey,
      divisionKey: match.divisionKey,
      homeTeamKey: match.homeTeamKey,
      awayTeamKey: match.awayTeamKey,
      roomName,
      mapKeys: [...match.mapKeys],
      provider: policy.provider,
      clubId: policy.clubId,
      status: "planned",
    });
  }

  return { plans, errors, warnings };
}
