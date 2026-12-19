import type {
  ProvisionedRoom,
  RoomProvisioner,
  RoomProvisioningPlan,
} from '@tm-league/room-provisioning';
import { describe, expect, it } from 'vitest';
import type {
  RoomPlanRepository,
  StoredRoomProvisioningPlan,
} from '../src/core/room-plan-repository.js';
import { RoomProvisioningOrchestrator } from '../src/core/room-provisioning-orchestrator.js';

const plan: RoomProvisioningPlan = {
  planId: 'MLE:scrim:scrim-1',
  leagueId: 'MLE',
  purpose: 'scrim',
  clubId: 144574,
  roomName: 'SCRIM TEST',
  maps: [{ key: 'BATTERY', uid: 'uid-battery' }],
  settings: {},
  region: 'ca-central',
  maxPlayers: 16,
  script: 'TrackMania/TM_Rounds_Online.Script.txt',
  scalable: false,
  password: true,
};

const room: ProvisionedRoom = {
  provider: 'nadeo-club',
  clubId: 144574,
  apiRoomId: '1163159',
  internalRoomId: '466491',
  name: 'SCRIM TEST',
  joinLink: 'join-link',
  source: 'automatic',
};

class MemoryRoomPlanRepository implements RoomPlanRepository {
  stored: StoredRoomProvisioningPlan = {
    plan,
    aggregateId: 'scrim-1',
    status: 'planned',
    createdAt: new Date('2026-09-05T20:00:00Z'),
  };

  async savePlanned(): Promise<boolean> { return false; }
  async get(): Promise<StoredRoomProvisioningPlan | null> { return structuredClone(this.stored); }

  async claimProvisioning(): Promise<StoredRoomProvisioningPlan | null> {
    if (this.stored.status !== 'planned') return null;
    this.stored.status = 'provisioning';
    return structuredClone(this.stored);
  }

  async markReady(_planId: string, provisioned: ProvisionedRoom): Promise<boolean> {
    if (this.stored.status !== 'provisioning') return false;
    this.stored.status = 'ready';
    this.stored.provider = provisioned.provider;
    this.stored.providerApiRoomId = provisioned.apiRoomId;
    this.stored.providerInternalRoomId = provisioned.internalRoomId;
    this.stored.joinLink = provisioned.joinLink;
    return true;
  }

  async markCreated(_id:string,identity:ProvisionedRoom):Promise<boolean>{
    if(this.stored.status!=='provisioning')return false;
    this.stored.provider=identity.provider;this.stored.providerApiRoomId=identity.apiRoomId;this.stored.providerInternalRoomId=identity.internalRoomId;return true;
  }
  async markUncertain():Promise<boolean>{if(this.stored.status!=='provisioning')return false;this.stored.status='uncertain';return true;}
  async claimRecovery():Promise<StoredRoomProvisioningPlan|null>{if(this.stored.status!=='uncertain'||!this.stored.providerApiRoomId)return null;this.stored.status='provisioning';return structuredClone(this.stored);}
  async markFailed(): Promise<boolean> {
    if (this.stored.status !== 'provisioning') return false;
    this.stored.status = 'failed';
    return true;
  }
}

class FakeProvisioner implements RoomProvisioner {
  calls: RoomProvisioningPlan[] = [];
  constructor(private readonly result: ProvisionedRoom | Error) {}

  async provision(input: RoomProvisioningPlan,onCreated?: (room:ProvisionedRoom)=>Promise<void>): Promise<ProvisionedRoom> {
    this.calls.push(structuredClone(input));
    if (this.result instanceof Error) throw this.result;
    await onCreated?.(this.result);
    return this.result;
  }

  async deactivate(): Promise<void> {}
}

describe('RoomProvisioningOrchestrator', () => {
  it('claims a plan, provisions the immutable snapshot, and marks it ready', async () => {
    const repository = new MemoryRoomPlanRepository();
    const provisioner = new FakeProvisioner(room);
    const orchestrator = new RoomProvisioningOrchestrator({
      roomPlanRepository: repository,
      roomProvisioner: provisioner,
      now: () => new Date('2026-09-05T20:30:00Z'),
    });

    await expect(orchestrator.provision(plan.planId)).resolves.toEqual(room);
    expect(provisioner.calls).toEqual([plan]);
    expect(repository.stored).toMatchObject({
      status: 'ready',
      provider: 'nadeo-club',
      providerApiRoomId: '1163159',
      providerInternalRoomId: '466491',
      joinLink: 'join-link',
    });
  });

  it('does not call the provider when another worker already claimed the plan', async () => {
    const repository = new MemoryRoomPlanRepository();
    repository.stored.status = 'provisioning';
    const provisioner = new FakeProvisioner(room);
    const orchestrator = new RoomProvisioningOrchestrator({
      roomPlanRepository: repository,
      roomProvisioner: provisioner,
    });

    await expect(orchestrator.provision(plan.planId)).resolves.toBeNull();
    expect(provisioner.calls).toEqual([]);
  });

  it('marks an ambiguous provider outcome uncertain and refuses automatic create retry', async () => {
    const repository = new MemoryRoomPlanRepository();
    const provisioner = new FakeProvisioner(new Error('Nadeo unavailable'));
    const orchestrator = new RoomProvisioningOrchestrator({
      roomPlanRepository: repository,
      roomProvisioner: provisioner,
    });

    await expect(orchestrator.provision(plan.planId)).rejects.toThrow('reconciliation required');
    expect(repository.stored.status).toBe('uncertain');
    await expect(orchestrator.provision(plan.planId)).resolves.toBeNull();
    expect(provisioner.calls).toHaveLength(1);
  });
});

it('recovers checkpointed identity without creating a second room',async()=>{
 const repository=new MemoryRoomPlanRepository();let creates=0,resumes=0;
 const provider:RoomProvisioner={async provision(_p,onCreated){creates++;await onCreated?.(room);throw Error('readback timed out');},async resume(_p,identity){resumes++;expect(identity.apiRoomId).toBe(room.apiRoomId);return room;},async deactivate(){}};
 const o=new RoomProvisioningOrchestrator({roomPlanRepository:repository,roomProvisioner:provider});
 await expect(o.provision(plan.planId)).rejects.toThrow('reconciliation required');
 expect(repository.stored.providerApiRoomId).toBe(room.apiRoomId);
 await expect(o.recoverKnownRoom(plan.planId)).resolves.toEqual(room);
 expect(creates).toBe(1);expect(resumes).toBe(1);
});
