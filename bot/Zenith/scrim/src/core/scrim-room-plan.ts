import type { RoomProvisioningPlan } from '@tm-league/room-provisioning';
import type { ScrimMapCandidate } from './map-selection.js';
import type { LeagueId } from './types.js';

export interface ScrimRoomPolicy {
  clubId: number;
  region: string;
  maxPlayers: number;
  script: string;
  settings: Record<string, string | number | boolean>;
  scalable: boolean;
  password: boolean;
}

export interface ScrimRoomPlanInput {
  scrimId: string;
  leagueId: LeagueId;
  roomName: string;
  maps: readonly ScrimMapCandidate[];
}

export function buildScrimRoomProvisioningPlan(
  input: ScrimRoomPlanInput,
  policy: ScrimRoomPolicy,
): RoomProvisioningPlan {
  if (!input.scrimId.trim()) throw new Error('scrimId is required');
  if (!input.roomName.trim()) throw new Error('roomName is required');
  if (input.maps.length === 0) throw new Error('at least one scrim map is required');
  if (!Number.isInteger(policy.clubId) || policy.clubId <= 0) {
    throw new Error('clubId must be a positive integer');
  }

  return {
    planId: `${input.leagueId}:scrim:${input.scrimId}`,
    leagueId: input.leagueId,
    purpose: 'scrim',
    clubId: policy.clubId,
    roomName: input.roomName,
    maps: input.maps.map((map) => ({ key: map.key, uid: map.uid })),
    settings: { ...policy.settings },
    region: policy.region,
    maxPlayers: policy.maxPlayers,
    script: policy.script,
    scalable: policy.scalable,
    password: policy.password,
  };
}
