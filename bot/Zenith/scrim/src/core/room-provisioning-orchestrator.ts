import type { ProvisionedRoom, RoomProvisioner } from '@tm-league/room-provisioning';
import type { RoomPlanRepository } from './room-plan-repository.js';

export interface RoomProvisioningOrchestratorDeps {
  roomPlanRepository: RoomPlanRepository;
  roomProvisioner: RoomProvisioner;
  now?: () => Date;
}

export class RoomProvisioningOrchestrator {
  private readonly now: () => Date;

  constructor(private readonly deps: RoomProvisioningOrchestratorDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async provision(planId: string): Promise<ProvisionedRoom | null> {
    const claimed = await this.deps.roomPlanRepository.claimProvisioning(planId, this.now());
    if (!claimed) return null;

    try {
      const room = await this.deps.roomProvisioner.provision(claimed.plan);
      const markedReady = await this.deps.roomPlanRepository.markReady(planId, room, this.now());
      if (!markedReady) {
        throw new Error(`Room plan ${planId} could not transition from provisioning to ready`);
      }
      return room;
    } catch (error) {
      await this.deps.roomPlanRepository.markFailed(planId, this.now());
      throw error;
    }
  }
}
