import { describe, expect, it } from 'vitest';
import { TM_SCRIM_ROOM_CONFIG } from '../src/generated/scrim-room.generated.js';

describe('MLE scrim room config scaffold', () => {
  it('keeps production room planning disabled until an approved recipe is configured', () => {
    expect(TM_SCRIM_ROOM_CONFIG).toMatchObject({
      schemaVersion: 1,
      leagueId: 'MLE',
      enabled: false,
      clubId: 51617,
      naming: null,
      policy: null,
    });
  });
});
