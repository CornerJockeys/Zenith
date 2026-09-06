import { describe, expect, it } from 'vitest';
import { selectScrimMaps, type ScrimMapCandidate } from '../src/core/map-selection.js';

const maps: ScrimMapCandidate[] = Array.from({ length: 12 }, (_, index) => ({
  key: `MAP-${index + 1}`,
  uid: `uid-${index + 1}`,
  name: `Map ${index + 1}`,
}));

const policy = {
  historyDays: 14,
  candidateFraction: 0.2,
  minCandidatePoolSize: 5,
};

describe('scrim map selection', () => {
  it('selects unique maps from the least-played candidate pool', () => {
    const counts = maps.map((map, index) => ({ mapKey: map.key, playCount: index < 5 ? 0 : 100 }));
    const selected = selectScrimMaps(maps, counts, 3, policy, () => 0.5);

    expect(selected).toHaveLength(3);
    expect(new Set(selected.map((map) => map.key)).size).toBe(3);
    expect(selected.every((map) => Number(map.key.split('-')[1]) <= 5)).toBe(true);
  });

  it('treats maps with no history as zero plays', () => {
    const selected = selectScrimMaps(maps.slice(0, 6), [{ mapKey: 'MAP-6', playCount: 10 }], 3, policy, () => 0);
    expect(selected.some((map) => map.key === 'MAP-6')).toBe(false);
  });

  it('fails rather than silently shortening a configured match plan', () => {
    expect(() => selectScrimMaps(maps.slice(0, 2), [], 3, policy)).toThrow('Not enough active maps');
  });
});
