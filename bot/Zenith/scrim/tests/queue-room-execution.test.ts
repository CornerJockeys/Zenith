import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';
import { describe, expect, it } from 'vitest';
import type { DomainEvent, EventOutbox, QueueRepository, ScrimRepository } from '../src/core/contracts.js';
import { QueueService } from '../src/core/queue-service.js';
import type { RoomPlanRepository, StoredRoomProvisioningPlan } from '../src/core/room-plan-repository.js';
import type { QueueEntry, ScrimSession, ScrimStatus } from '../src/core/types.js';

class QueueRepo implements QueueRepository {
  entries: QueueEntry[] = [];
  async enqueue(entry: QueueEntry): Promise<void> { this.entries.push(entry); }
  async remove(entryId: string, _leftAt: Date): Promise<boolean> {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== entryId);
    return this.entries.length !== before;
  }
  async listActive(leagueId: string, queueKey: string): Promise<QueueEntry[]> {
    return this.entries.filter((entry) => entry.leagueId === leagueId && entry.queueKey === queueKey);
  }
}

class ScrimRepo implements ScrimRepository {
  session: ScrimSession | null = null;
  constructor(private readonly queue: QueueRepo) {}
  async create(session: ScrimSession): Promise<void> { this.session = structuredClone(session); }
  async formFromQueue(
    leagueId: string,
    queueKey: string,
    queueSize: number,
    scrimId: string,
    formedAt: Date,
  ): Promise<ScrimSession | null> {
    const entries = (await this.queue.listActive(leagueId, queueKey)).slice(0, queueSize);
    if (entries.length < queueSize) return null;
    this.session = {
      id: scrimId,
      leagueId,
      queueKey,
      status: 'checkin',
      participants: entries.map((entry, index) => ({
        playerId: entry.playerId,
        discordUserId: entry.discordUserId,
        slot: index + 1,
        checkedInAt: null,
      })),
      createdAt: formedAt,
      startedAt: null,
      completedAt: null,
    };
    for (const entry of entries) await this.queue.remove(entry.id, formedAt);
    return structuredClone(this.session);
  }
  async get(): Promise<ScrimSession | null> { return this.session ? structuredClone(this.session) : null; }
  async findCurrentByPlayer(): Promise<ScrimSession | null> { return this.session ? structuredClone(this.session) : null; }
  async listCheckinBefore(): Promise<ScrimSession[]> { return []; }
  async cancelCheckin(): Promise<boolean> { return false; }
  async setStatus(_scrimId: string, status: ScrimStatus, at: Date): Promise<void> {
    if (!this.session) return;
    this.session.status = status;
    if (status === 'active') this.session.startedAt = at;
  }
  async checkIn(_scrimId: string, playerId: string, checkedInAt: Date): Promise<boolean> {
    const participant = this.session?.participants.find((candidate) => candidate.playerId === playerId);
    if (this.session?.status !== 'checkin' || !participant || participant.checkedInAt) return false;
    participant.checkedInAt = checkedInAt;
    return true;
  }
}

class RoomPlanRepo implements RoomPlanRepository {
  stored = new Map<string, StoredRoomProvisioningPlan>();
  async savePlanned(plan: RoomProvisioningPlan, aggregateId: string, createdAt: Date): Promise<boolean> {
    if (this.stored.has(plan.planId)) return false;
    this.stored.set(plan.planId, { plan, aggregateId, status: 'planned', createdAt });
    return true;
  }
  async get(planId: string): Promise<StoredRoomProvisioningPlan | null> {
    return this.stored.get(planId) ?? null;
  }
  async claimProvisioning(planId: string): Promise<StoredRoomProvisioningPlan | null> {
    const stored = this.stored.get(planId);
    if (!stored || stored.status !== 'planned') return null;
    const claimed = { ...stored, status: 'provisioning' as const };
    this.stored.set(planId, claimed);
    return claimed;
  }
  async markReady(planId: string, room: ProvisionedRoom): Promise<boolean> {
    const stored = this.stored.get(planId);
    if (!stored || stored.status !== 'provisioning') return false;
    this.stored.set(planId, {
      ...stored,
      status: 'ready',
      provider: room.provider,
      providerApiRoomId: room.apiRoomId,
      providerInternalRoomId: room.internalRoomId,
      joinLink: room.joinLink,
    });
    return true;
  }
  async markFailed(planId: string): Promise<boolean> {
    const stored = this.stored.get(planId);
    if (!stored || stored.status !== 'provisioning') return false;
    this.stored.set(planId, { ...stored, status: 'failed' });
    return true;
  }
}

class Outbox implements EventOutbox {
  events: DomainEvent[] = [];
  async publish(event: DomainEvent): Promise<void> { this.events.push(event); }
}

async function run(executor: (planId: string) => Promise<ProvisionedRoom | null>) {
  const queueRepository = new QueueRepo();
  const scrimRepository = new ScrimRepo(queueRepository);
  const roomPlanRepository = new RoomPlanRepo();
  const outbox = new Outbox();
  let id = 0;
  const service = new QueueService({
    queueRepository,
    scrimRepository,
    roomPlanRepository,
    roomPlanExecutor: executor,
    outbox,
    newId: () => `id-${++id}`,
    now: () => new Date('2026-09-05T20:45:00Z'),
    random: () => 0,
    roomPlanFactory: (session, maps) => ({
      planId: `${session.leagueId}:scrim:${session.id}`,
      leagueId: session.leagueId,
      purpose: 'scrim',
      clubId: 144574,
      roomName: 'SCRIM TEST',
      maps: maps.map(({ key, uid }) => ({ key, uid })),
      settings: {},
      region: 'ca-central',
      maxPlayers: 16,
      script: 'TrackMania/TM_Rounds_Online.Script.txt',
      scalable: false,
      password: true,
    }),
  });

  let scrimId = '';
  for (let index = 1; index <= 4; index += 1) {
    const result = await service.join({
      leagueId: 'MLE',
      queueKey: 'AL',
      playerId: `p${index}`,
      discordUserId: `d${index}`,
    });
    if (result.formedScrim) scrimId = result.formedScrim.id;
  }
  for (let index = 1; index <= 4; index += 1) {
    await service.checkIn(scrimId, `p${index}`);
  }
  return { outbox, scrimId };
}

describe('scrim room execution lifecycle', () => {
  it('emits room_ready when the executor provisions the persisted plan', async () => {
    const { outbox, scrimId } = await run(async () => ({
      provider: 'nadeo-club',
      clubId: 144574,
      apiRoomId: '1163159',
      internalRoomId: '466491',
      name: 'SCRIM TEST',
      joinLink: 'join-link',
      source: 'automatic',
    }));

    const ready = outbox.events.find((event) => event.topic === 'scrim.room_ready');
    expect(ready?.aggregateId).toBe(scrimId);
    expect(ready?.payload).toMatchObject({
      provider: 'nadeo-club',
      apiRoomId: '1163159',
      internalRoomId: '466491',
      joinAuthorized: false,
    });
    expect(ready?.payload).not.toHaveProperty('joinLink');
    expect(outbox.events.some((event) => event.topic === 'scrim.started')).toBe(true);
  });

  it('emits room_failed and still starts the scrim when provisioning fails', async () => {
    const { outbox, scrimId } = await run(async () => {
      throw new Error('Nadeo unavailable');
    });

    const failed = outbox.events.find((event) => event.topic === 'scrim.room_failed');
    expect(failed?.aggregateId).toBe(scrimId);
    expect(failed?.payload).toMatchObject({ message: 'Room provisioning requires review' });
    expect(outbox.events.some((event) => event.topic === 'scrim.room_ready')).toBe(false);
    expect(outbox.events.some((event) => event.topic === 'scrim.started')).toBe(true);
  });
});
