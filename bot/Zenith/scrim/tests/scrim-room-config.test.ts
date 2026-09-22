import { describe, expect, it } from 'vitest';
import { TM_SCRIM_ROOM_CONFIG } from '../src/generated/scrim-room.generated.js';

describe('Zenith scrim room configuration', () => {
  it('stays disabled until canonical Zenith room policy is configured', () => {
    expect(TM_SCRIM_ROOM_CONFIG).toMatchObject({
      schemaVersion: 1,
      leagueId: 'Zenith',
      enabled: false,
      clubId: 0,
      baseline: null,
      naming: null,
      policy: null,
    });
  });
});
