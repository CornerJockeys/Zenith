import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';
import { describe, expect, it } from 'vitest';
import type { DomainEvent, EventOutbox, QueueRepository, ScrimRepository } from '../src/core/contracts.js';
import { QueueService } from '../src/core/queue-service.js';
import type { RoomPlanRepository, StoredRoomProvisioningPlan } from '../src/core/room-plan-repository.js';
import type { QueueEntry, ScrimSession, ScrimStatus } from '../src/core/types.js';

class QueueRepo implements QueueRepository {
  entries: QueueEntry[] = [];
  async enqueue(entry: QueueEntry): Promise<void> { this.entries.push(entry); }
  async remove(entryId: string, _leftAt: Date): Promise<boolean> { const before=this.entries.length;this.entries = this.entries.filter((entry) => entry.id !== entryId);return this.entries.length!==before; }
  async listActive(leagueId: string, queueKey: string): Promise<QueueEntry[]> {
    return this.entries.filter((entry) => entry.leagueId === leagueId && entry.queueKey === queueKey);
  }
}

class ScrimRepo implements ScrimRepository {
  session: ScrimSession | null = null;
  constructor(private readonly queue: QueueRepo) {}
  async create(session: ScrimSession): Promise<void> { this.session = structuredClone(session); }
  async formFromQueue(leagueId: string, queueKey: string, queueSize: number, scrimId: string, formedAt: Date): Promise<ScrimSession | null> {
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
    if (participant) participant.checkedInAt = checkedInAt;
    return Boolean(participant);
  }
}

class RoomPlanRepo implements RoomPlanRepository {
  stored = new Map<string, StoredRoomProvisioningPlan>();

  async savePlanned(plan: RoomProvisioningPlan, aggregateId: string, createdAt: Date): Promise<boolean> {
    if (this.stored.has(plan.planId)) return false;
    this.stored.set(plan.planId, {
      plan: structuredClone(plan),
      aggregateId,
      status: 'planned',
      createdAt,
    });
    return true;
  }

  async get(planId: string): Promise<StoredRoomProvisioningPlan | null> {
    return this.stored.get(planId) ?? null;
  }

  async claimProvisioning(planId: string, _claimedAt: Date): Promise<StoredRoomProvisioningPlan | null> {
    const stored = this.stored.get(planId);
    if (!stored || stored.status !== 'planned') return null;
    const claimed: StoredRoomProvisioningPlan = { ...stored, status: 'provisioning' };
    this.stored.set(planId, claimed);
    return claimed;
  }

  async markReady(planId: string, room: ProvisionedRoom, _readyAt: Date): Promise<boolean> {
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

  async markFailed(planId: string, _failedAt: Date): Promise<boolean> {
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

describe('scrim room plan lifecycle', () => {
  it('requires durable storage whenever room planning is enabled', () => {
    const queueRepository = new QueueRepo();
    const scrimRepository = new ScrimRepo(queueRepository);
    const outbox = new Outbox();

    expect(() => new QueueService({
      queueRepository,
      scrimRepository,
      outbox,
      roomPlanFactory: () => ({
        planId: 'MLE:scrim:test',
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
      }),
    })).toThrow('roomPlanRepository is required');
  });

  it('persists one neutral room plan before publishing it from the activated scrim', async () => {
    const queueRepository = new QueueRepo();
    const scrimRepository = new ScrimRepo(queueRepository);
    const roomPlanRepository = new RoomPlanRepo();
    const outbox = new Outbox();
    let id = 0;

    const service = new QueueService({
      queueRepository,
      scrimRepository,
      roomPlanRepository,
      outbox,
      newId: () => `id-${++id}`,
      now: () => new Date('2026-09-05T08:00:00Z'),
      random: () => 0,
      roomPlanFactory: (session, maps) => ({
        planId: `${session.leagueId}:scrim:${session.id}`,
        leagueId: session.leagueId,
        purpose: 'scrim',
        clubId: 144574,
        roomName: 'SCRIM TEST',
        maps: maps.map((map) => ({ key: map.key, uid: map.uid })),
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

    const planId = `MLE:scrim:${scrimId}`;
    const stored = await roomPlanRepository.get(planId);
    expect(stored).toMatchObject({
      aggregateId: scrimId,
      status: 'planned',
      plan: {
        planId,
        purpose: 'scrim',
        clubId: 144574,
        roomName: 'SCRIM TEST',
      },
    });

    const roomEvents = outbox.events.filter((event) => event.topic === 'scrim.room_planned');
    expect(roomEvents).toHaveLength(1);
    expect(roomEvents[0]?.payload).toMatchObject({
      planId,
      purpose: 'scrim',
      clubId: 144574,
      roomName: 'SCRIM TEST',
    });

    const roomMaps = (roomEvents[0]?.payload as { maps: Array<{ key: string; uid: string }> }).maps;
    expect(stored?.plan.maps).toEqual(roomMaps);

    const started = outbox.events.find((event) => event.topic === 'scrim.started');
    expect(started?.payload).toMatchObject({ roomPlanId: planId });
    expect((started?.payload as { maps: Array<{ key: string; uid: string }> }).maps.map(({ key, uid }) => ({ key, uid }))).toEqual(roomMaps);
  });
});
