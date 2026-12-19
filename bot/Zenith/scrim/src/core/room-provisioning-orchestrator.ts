import type { ProvisionedRoom, RoomProvisioner } from '@tm-league/room-provisioning';
import type { RoomPlanRepository, StoredRoomProvisioningPlan } from './room-plan-repository.js';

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

  private async finish(claimed: StoredRoomProvisioningPlan, recover: boolean): Promise<ProvisionedRoom> {
    const {roomPlanRepository:repo,roomProvisioner:provider}=this.deps;
    const planId=claimed.plan.planId;
    try {
      let room:ProvisionedRoom;
      if(recover){
        if(!provider.resume||!claimed.provider||!claimed.providerApiRoomId)throw Error('Room recovery identity unavailable');
        room=await provider.resume(claimed.plan,{provider:claimed.provider,clubId:claimed.plan.clubId,apiRoomId:claimed.providerApiRoomId,internalRoomId:claimed.providerInternalRoomId,name:claimed.plan.roomName,source:'automatic'});
      }else{
        let checkpointed=false;
        room=await provider.provision(claimed.plan,async identity=>{
          if(!await repo.markCreated!(planId,identity,this.now()))throw Error('Room creation checkpoint unavailable');
          checkpointed=true;
        });
        if(!checkpointed)throw Error('Provider omitted creation checkpoint');
      }
      if(!room.joinLink||!await repo.markReady(planId,room,this.now()))throw Error('Room readiness could not be committed');
      return room;
    } catch {
      // Never return to planned. Even transport failure can mean create succeeded.
      await repo.markUncertain!(planId,this.now());
      throw Error('Room provider outcome uncertain; reconciliation required');
    }
  }

  async provision(planId: string): Promise<ProvisionedRoom|null> {
    const repo=this.deps.roomPlanRepository;
    if(!repo.markCreated||!repo.markUncertain)throw Error('Durable room execution repository required');
    const run=async()=>{const claimed=await repo.claimProvisioning(planId,this.now());return claimed?this.finish(claimed,false):null;};
    return repo.withExecutionLock?repo.withExecutionLock(planId,run):run();
  }

  // Explicit service entrypoint, not a scheduled retry; never calls create.
  async recoverKnownRoom(planId:string):Promise<ProvisionedRoom|null>{
    const repo=this.deps.roomPlanRepository;
    if(!repo.claimRecovery||!repo.markUncertain||!this.deps.roomProvisioner.resume)throw Error('Room recovery unavailable');
    const run=async()=>{const claimed=await repo.claimRecovery!(planId,this.now());return claimed?this.finish(claimed,true):null;};
    return repo.withExecutionLock?repo.withExecutionLock(planId,run):run();
  }
}
