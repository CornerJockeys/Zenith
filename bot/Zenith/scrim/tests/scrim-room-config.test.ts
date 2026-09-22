import { describe, expect, it } from 'vitest';
import { TM_SCRIM_ROOM_CONFIG } from '../src/generated/scrim-room.generated.js';

describe('MLE scrim room baseline', () => {
  it('preserves the read-only production baseline while automation remains disabled', () => {
    expect(TM_SCRIM_ROOM_CONFIG).toMatchObject({
      schemaVersion: 1,
      leagueId: 'MLE',
      enabled: false,
      clubId: 51617,
      naming: null,
      policy: null,
      baseline: {
        source: {
          activityId: 1162515,
          internalRoomId: 466224,
          roomName: 'SPE VS DOD AL M8',
        },
        policy: {
          region: 'ca-central',
          maxPlayers: 6,
          script: 'TrackMania/TM_Teams_Online.Script.txt',
          settings: {
            S_ForceLapsNb: -1,
            S_WarmUpNb: 1,
            S_WarmUpDuration: 60,
            S_DecoImageUrl_WhoAmIUrl: '/api/club/51617',
            S_FinishTimeout: 20,
            S_PointsLimit: 5,
          },
          scalable: false,
          password: true,
          shufflePlaylist: false,
        },
      },
    });
  });
});
