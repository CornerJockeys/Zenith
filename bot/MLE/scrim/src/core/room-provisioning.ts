import type { LeagueId } from './types.js';
import type { ScrimMapCandidate } from './map-selection.js';

export type RoomProvisioningMode = 'automatic' | 'fallback' | 'disabled';

export interface ScrimRoomPlan {
  scrimId: string;
  leagueId: LeagueId;
  queueKey: string;
  maps: ScrimMapCandidate[];
}

export interface ProvisionedRoom {
  provider: string;
  providerRoomId: string;
  providerActivityId?: string;
  name: string;
  joinLink?: string;
  password?: string;
  source: 'automatic' | 'fallback';
}

export interface RoomProvisioner {
  provision(plan: ScrimRoomPlan): Promise<ProvisionedRoom>;
  deactivate(room: ProvisionedRoom): Promise<void>;
}

export interface FallbackRoomDefinition {
  id: string;
  queueKey: string;
  mapKeys: string[];
  providerRoomId: string;
  providerActivityId?: string;
  name: string;
  joinLink?: string;
  password?: string;
}

export function findMatchingFallbackRoom(
  plan: ScrimRoomPlan,
  rooms: readonly FallbackRoomDefinition[],
): FallbackRoomDefinition | null {
  const requestedMaps = [...plan.maps.map((map) => map.key)].sort();

  return rooms.find((room) => {
    if (room.queueKey !== plan.queueKey) return false;
    if (room.mapKeys.length !== requestedMaps.length) return false;
    const roomMaps = [...room.mapKeys].sort();
    return roomMaps.every((mapKey, index) => mapKey === requestedMaps[index]);
  }) ?? null;
}
