// Parse structured Trackmania match exports without applying league-specific rules.
// Raw rounds remain in the original submitted evidence; this is a derived view.
function progress(p) {
  return Boolean((p?.cpTimes ?? []).some((n) => Number(n) > 0) ||
    Number(p?.nbRespawns ?? 0) > 0 ||
    Number(p?.roundPoints ?? 0) > 0 ||
    (p?.respawnTimes ?? []).length > 0 ||
    p?.finished === true);
}
function scoringRound(round) {
  if (round?.isOnPodium) return false;
  const players = Array.isArray(round?.players) ? round.players : [];
  // Zero awarded points is not itself proof of warmup: use scoring signals together.
  return players.some((p) => Number(p?.roundPoints ?? 0) > 0) ||
    (Array.isArray(round?.teamScores) && round.teamScores.some((n) => Number(n) > 0));
}
function playerKey(p) { return String(p?.login || p?.wsid || p?.name || "").trim(); }
export function parseMatchExport(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.maps)) {
    throw new TypeError("invalid_match_export");
  }
  const maps = input.maps.map((map, index) => {
    if (!map || !Array.isArray(map.rounds)) throw new TypeError("invalid_map_rounds");
    const evidence = map.rounds.map((round, roundIndex) => ({
      roundIndex, endTime: round.endTime ?? null,
      kind: round.isOnPodium ? "podium" : scoringRound(round) ? "scoring" : "non_scoring_review",
      hasScoringSignals: scoringRound(round),
    }));
    const scoring = map.rounds.filter((round) => scoringRound(round));
    const participantKeys = new Set();
    const playerSummary = new Map();
    for (const round of scoring) {
      for (const p of round.players ?? []) {
        const id = playerKey(p);
        if (!id) continue;
        const prior = playerSummary.get(id) ?? { name: p.name ?? id, teamIds: [], scoringRounds: 0, pointsAwarded: 0, progressed: false, finishedRounds: 0 };
        if (!prior.teamIds.includes(p.team)) prior.teamIds.push(p.team);
        prior.scoringRounds += 1;
        prior.pointsAwarded += Number(p.roundPoints ?? 0);
        prior.progressed ||= progress(p);
        prior.finishedRounds += p.finished === true ? 1 : 0;
        playerSummary.set(id, prior);
        if (progress(p)) participantKeys.add(id);
      }
    }
    const podiums = map.rounds.filter((round) => round?.isOnPodium);
    const podium = podiums.at(-1) ?? null;
    const podiumIdentity = (podium?.players ?? []).map((p) => ({
      login: p.login ?? null, wsid: p.wsid ?? null, name: p.name ?? null,
      team: p.team ?? null, points: p.points ?? null,
    }));
    return {
      mapIndex: index, uid: map.uid ?? null, name: map.name ?? null,
      rawRoundCount: map.rounds.length,
      scoringRoundCount: scoring.length,
      nonScoringReviewCount: evidence.filter((x) => x.kind === "non_scoring_review").length,
      podiumCount: podiums.length,
      rounds: evidence,
      participants: [...participantKeys],
      spectators: [...playerSummary].filter(([id, p]) => !participantKeys.has(id) && !p.progressed).map(([id]) => id),
      playerSummary: Object.fromEntries(playerSummary),
      finalPodium: podiumIdentity,
      finalTeamScores: podium?.teamScores ?? null,
      warnings: [
        ...(podiums.length !== 1 ? ["unexpected_podium_count"] : []),
        ...(evidence.some((x) => x.kind === "non_scoring_review") ? ["non_scoring_rounds_require_context_review"] : []),
      ],
    };
  });
  return {
    format: "zenith.match-export.v1", sourceName: input.name ?? null,
    createdTs: input.createdTs ?? null, serverName: input.serverName ?? null,
    serverLogin: input.serverLogin ?? null, gameMode: input.gameMode ?? null,
    maps,
    warnings: maps.flatMap((map) => map.warnings.map((code) => ({ mapIndex: map.mapIndex, code }))),
  };
}
