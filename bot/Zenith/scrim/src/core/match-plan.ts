import type { ScrimMapCandidate } from './map-selection.js';
import type { PlayerId, ScrimSession } from './types.js';

export type ScrimSide = 'A' | 'B' | 'C' | 'D';

export interface SideAssignment {
  playerId: PlayerId;
  side: ScrimSide;
}

export interface PlannedScrimMap extends ScrimMapCandidate {
  order: number;
}

export const SLOT_ORDER_POLICY_VERSION = 'slot-order-v1';
export const FFA_SLOT_ORDER_POLICY_VERSION = 'ffa-slot-order-v1';
export type FfaSlot = 'A' | 'B' | 'C' | 'D';
export function createFfaSlotAssignments(session: ScrimSession): {playerId:PlayerId;side:FfaSlot}[] {
 const participants=[...session.participants].sort((a,b)=>a.slot-b.slot);
 if(participants.length!==4||new Set(participants.map(p=>p.playerId)).size!==4||new Set(participants.map(p=>p.slot)).size!==4||participants.some(p=>!Number.isSafeInteger(p.slot)||p.slot<0))throw Error('Free-for-all requires four distinct players and queue slots');
 const slots: FfaSlot[]=['A','B','C','D'];
 return participants.map((p,i)=>({playerId:p.playerId,side:slots[i]!}));
}

export function createSlotOrderAssignments(session: ScrimSession): SideAssignment[] {
  const participants = [...session.participants].sort((a, b) => a.slot - b.slot);
  if (participants.length < 2 || participants.length % 2 !== 0) {
    throw new Error('Scrim side assignment requires an even number of participants');
  }

  const midpoint = participants.length / 2;
  return participants.map((participant, index) => ({
    playerId: participant.playerId,
    side: index < midpoint ? 'A' : 'B',
  }));
}

export interface MatchPlanRepository {
  readonly lifecycleEventsAtomic?: boolean;
  activateWithPlan(
    scrimId: string,
    assignments: SideAssignment[],
    maps: PlannedScrimMap[],
    sidePolicyVersion: string,
    startedAt: Date,
  ): Promise<boolean>;
  listSideAssignments(scrimId: string): Promise<SideAssignment[]>;
  listPlannedMaps(scrimId: string): Promise<PlannedScrimMap[]>;
}
