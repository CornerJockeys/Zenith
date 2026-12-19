import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';

export type RoomPlanStatus =
  | 'planned'
  | 'provisioning'
  | 'ready'
  | 'active'
  | 'completed'
  | 'deactivated'
  | 'uncertain'
  | 'failed'
  | 'fallback';

export interface StoredRoomProvisioningPlan {
  plan: RoomProvisioningPlan;
  aggregateId: string;
  status: RoomPlanStatus;
  provider?: string;
  providerApiRoomId?: string;
  providerInternalRoomId?: string;
  joinLink?: string;
  createdAt: Date;
}

export interface RoomPlanRepository {
  withExecutionLock?<T>(planId:string,run:()=>Promise<T>):Promise<T>;
  savePlanned(
    plan: RoomProvisioningPlan,
    aggregateId: string,
    createdAt: Date,
  ): Promise<boolean>;
  get(planId: string): Promise<StoredRoomProvisioningPlan | null>;
  claimProvisioning(planId: string, claimedAt: Date): Promise<StoredRoomProvisioningPlan | null>;
  markReady(planId: string, room: ProvisionedRoom, readyAt: Date): Promise<boolean>;
  markFailed(planId: string, failedAt: Date): Promise<boolean>;
  markCreated?(planId: string, room: ProvisionedRoom, at: Date): Promise<boolean>;
  markUncertain?(planId: string, at: Date): Promise<boolean>;
  claimRecovery?(planId: string, at: Date): Promise<StoredRoomProvisioningPlan | null>;
}
