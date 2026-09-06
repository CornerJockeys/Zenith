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

  async markFailed(): Promise<boolean> {
    if (this.stored.status !== 'provisioning') return false;
    this.stored.status = 'failed';
    return true;
  }
}

class FakeProvisioner implements RoomProvisioner {
  calls: RoomProvisioningPlan[] = [];
  constructor(private readonly result: ProvisionedRoom | Error) {}

  async provision(input: RoomProvisioningPlan): Promise<ProvisionedRoom> {
    this.calls.push(structuredClone(input));
    if (this.result instanceof Error) throw this.result;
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

  it('marks the plan failed and rethrows when the provider fails', async () => {
    const repository = new MemoryRoomPlanRepository();
    const provisioner = new FakeProvisioner(new Error('Nadeo unavailable'));
    const orchestrator = new RoomProvisioningOrchestrator({
      roomPlanRepository: repository,
      roomProvisioner: provisioner,
    });

    await expect(orchestrator.provision(plan.planId)).rejects.toThrow('Nadeo unavailable');
    expect(repository.stored.status).toBe('failed');
  });
});
