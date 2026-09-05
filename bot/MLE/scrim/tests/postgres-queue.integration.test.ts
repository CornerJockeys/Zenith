import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { QueueService } from '../src/core/queue-service.js';
import { createDatabasePool } from '../src/persistence/pool.js';
import {
  PostgresEventOutbox,
  PostgresQueueRepository,
  PostgresScrimRepository,
} from '../src/persistence/postgres-repositories.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('Postgres queue lifecycle', () => {
  const pool = createDatabasePool(databaseUrl!);
  const queueRepository = new PostgresQueueRepository(pool);
  const scrimRepository = new PostgresScrimRepository(pool);
  const outbox = new PostgresEventOutbox(pool);

  let nowTick = 0;
  const service = new QueueService({
    queueRepository,
    scrimRepository,
    outbox,
    now: () => new Date(Date.UTC(2026, 8, 5, 2, 0, nowTick++)),
    newId: (() => {
      let id = 0;
      return () => `test-${++id}`;
    })(),
  });

  beforeAll(async () => {
    await pool.query('SELECT 1');
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE TABLE
        event_outbox,
        rating_event_entries,
        rating_events,
        eligibility_ledger,
        scrim_submissions,
        scrim_maps,
        scrim_participants,
        scrim_sessions,
        queue_entries
      RESTART IDENTITY CASCADE
    `);
    nowTick = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('persists FIFO formation, queue consumption, check-ins, and active transition', async () => {
    let formedScrimId: string | null = null;

    for (let index = 1; index <= 4; index += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'AL',
        playerId: `player-${index}`,
        discordUserId: `discord-${index}`,
      });
      formedScrimId = result.formedScrim?.id ?? formedScrimId;
    }

    expect(formedScrimId).not.toBeNull();
    expect(await queueRepository.listActive('MLE', 'AL')).toEqual([]);

    const formed = await scrimRepository.get(formedScrimId!);
    expect(formed?.status).toBe('checkin');
    expect(formed?.participants.map((participant) => participant.playerId)).toEqual([
      'player-1',
      'player-2',
      'player-3',
      'player-4',
    ]);

    for (let index = 1; index <= 3; index += 1) {
      const state = await service.checkIn(formedScrimId!, `player-${index}`);
      expect(state.status).toBe('checkin');
    }

    const active = await service.checkIn(formedScrimId!, 'player-4');
    expect(active.status).toBe('active');
    expect(active.startedAt).not.toBeNull();

    const persisted = await scrimRepository.get(formedScrimId!);
    expect(persisted?.status).toBe('active');
    expect(persisted?.participants.every((participant) => participant.checkedInAt)).toBe(true);

    const topics = await pool.query<{ topic: string }>(
      'SELECT topic FROM event_outbox ORDER BY occurred_at ASC, id ASC',
    );
    expect(topics.rows.map((row) => row.topic)).toEqual([
      'queue.joined',
      'queue.joined',
      'queue.joined',
      'queue.joined',
      'scrim.formed',
      'scrim.checked_in',
      'scrim.checked_in',
      'scrim.checked_in',
      'scrim.checked_in',
      'scrim.started',
    ]);
  });
});
