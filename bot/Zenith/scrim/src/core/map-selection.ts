import type { LeagueId, PlayerId } from './types.js';

export interface ScrimMapCandidate {
  key: string;
  uid: string;
  name: string;
}

export interface MapPlayCount {
  mapKey: string;
  playCount: number;
}

export interface MapHistoryRepository {
  getPlayCounts(
    leagueId: LeagueId,
    playerIds: PlayerId[],
    mapKeys: string[],
    since: Date,
  ): Promise<MapPlayCount[]>;
}

export interface MapSelectionPolicy {
  historyDays: number;
  candidateFraction: number;
  minCandidatePoolSize: number;
}

export function selectScrimMaps(
  maps: ScrimMapCandidate[],
  counts: MapPlayCount[],
  count: number,
  policy: MapSelectionPolicy,
  random: () => number = Math.random,
): ScrimMapCandidate[] {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('Map count must be a positive integer');
  }
  if (maps.length < count) {
    throw new Error(`Not enough active maps: requested ${count}, available ${maps.length}`);
  }

  const countByKey = new Map(counts.map((entry) => [entry.mapKey, entry.playCount]));
  const ranked = [...maps].sort((a, b) => {
    const countDelta = (countByKey.get(a.key) ?? 0) - (countByKey.get(b.key) ?? 0);
    return countDelta !== 0 ? countDelta : a.key.localeCompare(b.key);
  });

  const requestedPoolSize = Math.max(
    policy.minCandidatePoolSize,
    Math.ceil(ranked.length * policy.candidateFraction),
    count,
  );
  const pool = ranked.slice(0, Math.min(ranked.length, requestedPoolSize));

  // Fisher-Yates with injected randomness keeps selection testable and avoids
  // coupling map policy to a particular runtime or persistence implementation.
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [pool[index], pool[swapIndex]] = [pool[swapIndex]!, pool[index]!];
  }

  return pool.slice(0, count);
}
