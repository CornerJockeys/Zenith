import type { RoomProvisioningPlan } from '@tm-league/room-provisioning';

export type RoomPlanStatus = 'planned';

export interface StoredRoomProvisioningPlan {
  plan: RoomProvisioningPlan;
  aggregateId: string;
  status: RoomPlanStatus;
  createdAt: Date;
}

export interface RoomPlanRepository {
  savePlanned(
    plan: RoomProvisioningPlan,
    aggregateId: string,
    createdAt: Date,
  ): Promise<boolean>;
  get(planId: string): Promise<StoredRoomProvisioningPlan | null>;
}
