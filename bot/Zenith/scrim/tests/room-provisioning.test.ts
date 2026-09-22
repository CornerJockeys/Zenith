import { describe, expect, it } from 'vitest';
import { findMatchingFallbackRoom, type ScrimRoomPlan } from '../src/core/room-provisioning.js';

const plan: ScrimRoomPlan = {
  scrimId: 'scrim-1',
  leagueId: 'MLE',
  queueKey: 'AL',
  maps: [
    { key: 'BATTERY', uid: 'uid-1', name: 'Battery [E]' },
    { key: 'BELIZE', uid: 'uid-2', name: 'Belize [E]' },
    { key: 'NIRVANA', uid: 'uid-3', name: 'Nirvana [E]' },
  ],
};

describe('fallback room matching', () => {
  it('matches a pre-created room by queue and logical map set', () => {
    expect(findMatchingFallbackRoom(plan, [
      {
        id: 'al-preset-1',
        queueKey: 'AL',
        mapKeys: ['NIRVANA', 'BATTERY', 'BELIZE'],
        providerRoomId: '123',
        name: 'MLE AL Fallback 1',
      },
    ])).toMatchObject({ id: 'al-preset-1' });
  });

  it('does not match the same maps from a different queue', () => {
    expect(findMatchingFallbackRoom(plan, [
      {
        id: 'cl-preset-1',
        queueKey: 'CL',
        mapKeys: ['NIRVANA', 'BATTERY', 'BELIZE'],
        providerRoomId: '456',
        name: 'MLE CL Fallback 1',
      },
    ])).toBeNull();
  });

  it('does not accept an incomplete or different map preset', () => {
    expect(findMatchingFallbackRoom(plan, [
      {
        id: 'al-preset-2',
        queueKey: 'AL',
        mapKeys: ['BATTERY', 'BELIZE', 'SKRRRT'],
        providerRoomId: '789',
        name: 'MLE AL Fallback 2',
      },
    ])).toBeNull();
  });
});
