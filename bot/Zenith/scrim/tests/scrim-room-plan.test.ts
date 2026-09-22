import { describe, expect, it } from 'vitest';
import { buildScrimRoomProvisioningPlan, type ScrimRoomPolicy } from '../src/core/scrim-room-plan.js';

const policy: ScrimRoomPolicy = {
  clubId: 51617,
  region: 'ca-central',
  maxPlayers: 16,
  script: 'TrackMania/TM_Rounds_Online.Script.txt',
  settings: {
    S_UseTieBreak: false,
    S_WarmUpNb: 1,
  },
  scalable: false,
  password: true,
};

describe('scrim room provisioning plan adapter', () => {
  it('converts resolved scrim inputs into the neutral shared room plan', () => {
    expect(buildScrimRoomProvisioningPlan({
      scrimId: 'scrim-123',
      leagueId: 'MLE',
      roomName: 'SCRIM AL 123',
      maps: [
        { key: 'BATTERY', uid: 'uid-battery', name: 'Battery [E]' },
        { key: 'BELIZE', uid: 'uid-belize', name: 'Belize [E]' },
        { key: 'NIRVANA', uid: 'uid-nirvana', name: 'Nirvana [E]' },
      ],
    }, policy)).toEqual({
      planId: 'MLE:scrim:scrim-123',
      leagueId: 'MLE',
      purpose: 'scrim',
      clubId: 51617,
      roomName: 'SCRIM AL 123',
      maps: [
        { key: 'BATTERY', uid: 'uid-battery' },
        { key: 'BELIZE', uid: 'uid-belize' },
        { key: 'NIRVANA', uid: 'uid-nirvana' },
      ],
      settings: {
        S_UseTieBreak: false,
        S_WarmUpNb: 1,
      },
      region: 'ca-central',
      maxPlayers: 16,
      script: 'TrackMania/TM_Rounds_Online.Script.txt',
      scalable: false,
      password: true,
    });
  });

  it('rejects invalid room inputs before they reach the provider', () => {
    expect(() => buildScrimRoomProvisioningPlan({
      scrimId: '',
      leagueId: 'MLE',
      roomName: 'SCRIM AL 123',
      maps: [],
    }, policy)).toThrow('scrimId is required');
  });
});
