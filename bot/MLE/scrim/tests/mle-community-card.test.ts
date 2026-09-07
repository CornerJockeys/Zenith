import { describe, expect, it } from 'vitest';
import type { LeaguePlayerProfile } from '../src/core/player-profile.js';
import { buildMleEligibilityCard } from '../src/integrations/mle-community-card.js';

function profile(attributes: Record<string, unknown> = {}): LeaguePlayerProfile {
  return {
    playerId: 'player-1',
    accountId: 'player-1',
    leagueName: 'Test Player',
    tmName: 'TestPlayerTM',
    discordId: null,
    team: 'Jets',
    division: 'AL',
    rostered: true,
    attributes: {
      salary: 5,
      ...attributes,
    },
  };
}

describe('MLE community card season stamp', () => {
  it('falls back to the current season from league configuration', () => {
    const card = buildMleEligibilityCard(profile(), 0);

    expect(card.seasonEntry).toBe('S3');
    expect(card.seasonStampKey).toBe('s3');
  });

  it('uses a tracked player season entry when one is present', () => {
    const card = buildMleEligibilityCard(profile({ seasonEntry: 'S1' }), 0);

    expect(card.seasonEntry).toBe('S1');
    expect(card.seasonStampKey).toBe('s1');
  });
});
