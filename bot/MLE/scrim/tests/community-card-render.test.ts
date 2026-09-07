import { describe, expect, it } from 'vitest';
import { renderEligibilityCardPng } from '../src/community-card/render.js';
import type { EligibilityCardData } from '../src/community-card/types.js';

const card: EligibilityCardData = {
  schemaVersion: 2,
  leagueId: 'MLE',
  playerId: 'player-1',
  accountId: 'player-1',
  leagueName: 'Corners',
  tmName: 'Corners-',
  team: 'Jets',
  division: 'AL',
  status: 'Ineligible',
  eligibilityPoints: 0,
  eligibilityPointsRequired: 30,
  eligibilityLabel: 'SCRIM PTS',
  seasonEntry: 'S3',
  primaryMetric: { label: 'SALARY', value: 5 },
  staffBadge: null,
  teamFrameKey: 'jets',
  teamLogoKey: 'jets',
  divisionStampKey: 'al',
  seasonStampKey: 's3',
  staffStampKey: null,
};

function expectPng(png: Buffer): void {
  expect(png.length).toBeGreaterThan(1000);
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
}

describe('eligibility card renderer', () => {
  it('returns a PNG buffer without requiring a Discord avatar', async () => {
    const png = await renderEligibilityCardPng(card);
    expectPng(png);
  });

  it('renders safely with long display values', async () => {
    const png = await renderEligibilityCardPng({
      ...card,
      leagueName: 'VeryLongLeagueDisplayName',
      tmName: 'Very.Long.Trackmania.Name.123',
      team: 'Extremely Long Team Name',
      status: 'Temporarily Ineligible',
    });

    expectPng(png);
  });

  it('renders safely with a staff badge', async () => {
    const png = await renderEligibilityCardPng({
      ...card,
      staffBadge: {
        value: 'AGM',
        topLabel: 'FRANCHISE',
        bottomLabel: 'STAFF',
      },
      staffStampKey: 'agm',
    });

    expectPng(png);
  });
});
