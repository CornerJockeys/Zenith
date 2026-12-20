import { describe, expect, it } from 'vitest';
import {
  createSlotOrderAssignments,
  createFfaSlotAssignments,
  FFA_SLOT_ORDER_POLICY_VERSION,
  SLOT_ORDER_POLICY_VERSION,
} from '../src/core/match-plan.js';
import type { ScrimSession } from '../src/core/types.js';

function session(slots: number[]): ScrimSession {
  return {
    id: 'scrim-1',
    leagueId: 'MLE',
    queueKey: 'AL',
    status: 'checkin',
    participants: slots.map((slot) => ({
      playerId: `p${slot}`,
      discordUserId: `d${slot}`,
      slot,
      checkedInAt: new Date('2026-09-05T02:00:00Z'),
    })),
    createdAt: new Date('2026-09-05T01:55:00Z'),
    startedAt: null,
    completedAt: null,
  };
}

describe('slot-order match plan', () => {
  it('assigns the first half of ordered slots to A and the second half to B', () => {
    expect(createSlotOrderAssignments(session([4, 2, 1, 3]))).toEqual([
      { playerId: 'p1', side: 'A' },
      { playerId: 'p2', side: 'A' },
      { playerId: 'p3', side: 'B' },
      { playerId: 'p4', side: 'B' },
    ]);
  });

  it('keeps the assignment policy explicitly versioned', () => {
    expect(SLOT_ORDER_POLICY_VERSION).toBe('slot-order-v1');
  });

  it('rejects odd participant counts', () => {
    expect(() => createSlotOrderAssignments(session([1, 2, 3]))).toThrow('even number');
  });
});

describe('free-for-all slot plan',()=>{
 it('creates four independent slots in stable check-in order',()=>{
  expect(FFA_SLOT_ORDER_POLICY_VERSION).toBe('ffa-slot-order-v1');
  expect(createFfaSlotAssignments(session([4,2,1,3]))).toEqual([
   {playerId:'p1',side:'A'},{playerId:'p2',side:'B'},{playerId:'p3',side:'C'},{playerId:'p4',side:'D'}
  ]);
 });
 it('rejects incomplete and duplicate fields',()=>{
  expect(()=>createFfaSlotAssignments(session([1,2,3]))).toThrow('four distinct');
  expect(()=>createFfaSlotAssignments(session([1,2,2,4]))).toThrow('four distinct');
 });
});
