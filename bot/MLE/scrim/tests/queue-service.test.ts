import { describe, expect, it } from 'vitest';
import type { DomainEvent, EventOutbox, QueueRepository, ScrimRepository } from '../src/core/contracts.js';
import { QueueService } from '../src/core/queue-service.js';
import type { QueueEntry, ScrimSession, ScrimStatus } from '../src/core/types.js';

class MemoryQueueRepository implements QueueRepository {
  entries: Array<QueueEntry & { leftAt: Date | null }> = [];

  async enqueue(entry: QueueEntry): Promise<void> {
    this.entries.push({ ...entry, leftAt: null });
  }

  async remove(entryId: string, leftAt: Date): Promise<void> {
    const entry = this.entries.find((candidate) => candidate.id === entryId);
    if (entry) entry.leftAt = leftAt;
  }

  async listActive(leagueId: string, queueKey: string): Promise<QueueEntry[]> {
    return this.entries
      .filter((entry) => entry.leagueId === leagueId && entry.queueKey === queueKey && entry.leftAt === null)
      .map(({ leftAt: _leftAt, ...entry }) => entry);
  }
}

class MemoryScrimRepository implements ScrimRepository {
  sessions = new Map<string, ScrimSession>();

  async create(session: ScrimSession): Promise<void> {
    this.sessions.set(session.id, structuredClone(session));
  }

  async get(scrimId: string): Promise<ScrimSession | null> {
    const session = this.sessions.get(scrimId);
    return session ? structuredClone(session) : null;
  }

  async findCurrentByPlayer(leagueId: string, playerId: string): Promise<ScrimSession | null> {
    const sessions = [...this.sessions.values()]
      .filter((session) => session.leagueId === leagueId)
      .filter((session) => ['forming', 'checkin', 'active', 'submitted'].includes(session.status))
      .filter((session) => session.participants.some((participant) => participant.playerId === playerId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return sessions[0] ? structuredClone(sessions[0]) : null;
  }

  async setStatus(scrimId: string, status: ScrimStatus, at: Date): Promise<void> {
    const session = this.sessions.get(scrimId);
    if (!session) return;
    session.status = status;
    if (status === 'active') session.startedAt = at;
  }

  async checkIn(scrimId: string, playerId: string, checkedInAt: Date): Promise<void> {
    const session = this.sessions.get(scrimId);
    const participant = session?.participants.find((candidate) => candidate.playerId === playerId);
    if (participant) participant.checkedInAt = checkedInAt;
  }
}

class MemoryOutbox implements EventOutbox {
  events: DomainEvent[] = [];

  async publish(event: DomainEvent): Promise<void> {
    this.events.push(event);
  }
}

function harness() {
  const queueRepository = new MemoryQueueRepository();
  const scrimRepository = new MemoryScrimRepository();
  const outbox = new MemoryOutbox();
  let tick = 0;
  let id = 0;
  const base = Date.UTC(2026, 8, 5, 2, 0, 0);
  const service = new QueueService({
    queueRepository,
    scrimRepository,
    outbox,
    now: () => new Date(base + tick++ * 1000),
    newId: () => `id-${++id}`,
  });
  return { service, queueRepository, scrimRepository, outbox };
}

describe('QueueService', () => {
  it('rejects duplicate active queue entries', async () => {
    const { service } = harness();
    await service.join({ leagueId: 'MLE', queueKey: 'AL', playerId: 'p1', discordUserId: 'd1' });

    await expect(
      service.join({ leagueId: 'MLE', queueKey: 'AL', playerId: 'p1', discordUserId: 'd1' }),
    ).rejects.toThrow('already queued');
  });

  it('forms a four-player scrim in FIFO order and consumes those queue entries', async () => {
    const { service, queueRepository, outbox } = harness();

    for (let i = 1; i <= 4; i += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'AL',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });

      if (i < 4) expect(result.formedScrim).toBeNull();
      else {
        expect(result.formedScrim?.status).toBe('checkin');
        expect(result.formedScrim?.participants.map((participant) => participant.playerId)).toEqual([
          'p1',
          'p2',
          'p3',
          'p4',
        ]);
      }
    }

    expect(await queueRepository.listActive('MLE', 'AL')).toEqual([]);
    expect(outbox.events.some((event) => event.topic === 'scrim.formed')).toBe(true);
  });

  it('leaves a queue without affecting other entries', async () => {
    const { service, queueRepository } = harness();
    await service.join({ leagueId: 'MLE', queueKey: 'CL', playerId: 'p1', discordUserId: 'd1' });
    await service.join({ leagueId: 'MLE', queueKey: 'CL', playerId: 'p2', discordUserId: 'd2' });

    expect(await service.leave('MLE', 'CL', 'p1')).toBe(true);
    expect((await queueRepository.listActive('MLE', 'CL')).map((entry) => entry.playerId)).toEqual(['p2']);
    expect(await service.leave('MLE', 'CL', 'missing')).toBe(false);
  });

  it('starts a scrim only after all four participants check in', async () => {
    const { service } = harness();
    let scrimId = '';

    for (let i = 1; i <= 4; i += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'ML',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });
      if (result.formedScrim) scrimId = result.formedScrim.id;
    }

    for (let i = 1; i <= 3; i += 1) {
      const scrim = await service.checkIn(scrimId, `p${i}`);
      expect(scrim.status).toBe('checkin');
    }

    const started = await service.checkIn(scrimId, 'p4');
    expect(started.status).toBe('active');
    expect(started.startedAt).not.toBeNull();
  });

  it('finds the current scrim when a player checks in without a scrim id', async () => {
    const { service } = harness();
    for (let i = 1; i <= 4; i += 1) {
      await service.join({
        leagueId: 'MLE',
        queueKey: 'AL',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });
    }

    const checkedIn = await service.checkInCurrent('MLE', 'p1');
    expect(checkedIn.participants.find((participant) => participant.playerId === 'p1')?.checkedInAt).not.toBeNull();
  });
});
