import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { QueueService } from '../src/core/queue-service.js';
import { createPool } from '../src/persistence/pool.js';
import {
  PostgresEventOutbox,
  PostgresQueueRepository,
  PostgresScrimRepository,
} from '../src/persistence/postgres-repositories.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('Postgres queue lifecycle', () => {
  const pool = createPool(databaseUrl!);
  const queueRepository = new PostgresQueueRepository(pool);
  const scrimRepository = new PostgresScrimRepository(pool);
  const outbox = new PostgresEventOutbox(pool);

  let nowTick = 0;
  let id = 0;
  const service = new QueueService({
    queueRepository,
    scrimRepository,
    outbox,
    now: () => new Date(Date.UTC(2026, 8, 5, 2, 0, nowTick++)),
    newId: () => `test-${++id}`,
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
    id = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('persists FIFO formation, queue consumption, player-scoped check-ins, and active transition', async () => {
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
      const state = await service.checkInCurrent('MLE', `player-${index}`);
      expect(state.status).toBe('checkin');
    }

    const active = await service.checkInCurrent('MLE', 'player-4');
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

  it('forms exactly two non-overlapping scrims from eight simultaneous joins', async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, offset) => {
        const index = offset + 1;
        return service.join({
          leagueId: 'MLE',
          queueKey: 'CL',
          playerId: `concurrent-player-${index}`,
          discordUserId: `concurrent-discord-${index}`,
        });
      }),
    );

    expect(await queueRepository.listActive('MLE', 'CL')).toEqual([]);

    const sessions = await pool.query<{ id: string }>(
      `SELECT id FROM scrim_sessions
       WHERE league_id = 'MLE' AND queue_key = 'CL'
       ORDER BY created_at ASC, id ASC`,
    );
    expect(sessions.rows).toHaveLength(2);

    const participants = await pool.query<{ player_id: string; scrim_id: string }>(
      `SELECT player_id, scrim_id
       FROM scrim_participants
       WHERE scrim_id = ANY($1::text[])
       ORDER BY player_id ASC`,
      [sessions.rows.map((row) => row.id)],
    );
    expect(participants.rows).toHaveLength(8);
    expect(new Set(participants.rows.map((row) => row.player_id)).size).toBe(8);
    expect(new Set(participants.rows.map((row) => row.scrim_id)).size).toBe(2);
  });

  it('cancels stale check-in sessions and preserves an auditable event', async () => {
    let scrimId = '';
    for (let index = 1; index <= 4; index += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'ML',
        playerId: `expiry-player-${index}`,
        discordUserId: `expiry-discord-${index}`,
      });
      if (result.formedScrim) scrimId = result.formedScrim.id;
    }

    await service.checkIn(scrimId, 'expiry-player-1');
    await pool.query(
      `UPDATE scrim_sessions
       SET created_at = $2
       WHERE id = $1`,
      [scrimId, new Date(Date.UTC(2026, 8, 5, 1, 0, 0))],
    );

    const cancelled = await service.cancelExpiredCheckins('MLE', 10 * 60 * 1000);
    expect(cancelled.map((session) => session.id)).toContain(scrimId);

    const persisted = await scrimRepository.get(scrimId);
    expect(persisted?.status).toBe('cancelled');
    expect(persisted?.completedAt).not.toBeNull();

    const event = await pool.query<{ topic: string; payload: { missingPlayerIds: string[] } }>(
      `SELECT topic, payload
       FROM event_outbox
       WHERE aggregate_id = $1 AND topic = 'scrim.checkin_expired'`,
      [scrimId],
    );
    expect(event.rows[0]?.topic).toBe('scrim.checkin_expired');
    expect(event.rows[0]?.payload.missingPlayerIds).toEqual([
      'expiry-player-2',
      'expiry-player-3',
      'expiry-player-4',
    ]);
  });
});
