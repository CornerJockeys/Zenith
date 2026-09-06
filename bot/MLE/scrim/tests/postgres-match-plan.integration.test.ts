import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSlotOrderAssignments, SLOT_ORDER_POLICY_VERSION } from '../src/core/match-plan.js';
import type { PlannedScrimMap } from '../src/core/match-plan.js';
import type { ScrimSession } from '../src/core/types.js';
import { PostgresMatchPlanRepository } from '../src/persistence/postgres-match-plan-repository.js';
import { createPool } from '../src/persistence/pool.js';
import { PostgresScrimRepository } from '../src/persistence/postgres-repositories.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('Postgres match plan', () => {
  const pool = createPool(databaseUrl!);
  const scrimRepository = new PostgresScrimRepository(pool);
  const matchPlanRepository = new PostgresMatchPlanRepository(pool);

  const maps: PlannedScrimMap[] = [
    { order: 1, key: 'BATTERY', uid: 'uid-battery', name: 'Battery' },
    { order: 2, key: 'NIRVANA', uid: 'uid-nirvana', name: 'Nirvana' },
    { order: 3, key: 'SKRRRT', uid: 'uid-skrrrt', name: 'Skrrrt' },
  ];

  beforeAll(async () => {
    await pool.query('SELECT 1');
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE TABLE
        scrim_side_assignments,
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
  });

  afterAll(async () => {
    await pool.end();
  });

  function makeSession(): ScrimSession {
    return {
      id: 'match-plan-scrim',
      leagueId: 'MLE',
      queueKey: 'AL',
      status: 'checkin',
      participants: [1, 2, 3, 4].map((slot) => ({
        playerId: `player-${slot}`,
        discordUserId: `discord-${slot}`,
        slot,
        checkedInAt: null,
      })),
      createdAt: new Date('2026-09-05T02:00:00Z'),
      startedAt: null,
      completedAt: null,
    };
  }

  it('refuses activation while any participant is unchecked', async () => {
    const session = makeSession();
    await scrimRepository.create(session);

    for (const participant of session.participants.slice(0, 3)) {
      await scrimRepository.checkIn(session.id, participant.playerId, new Date('2026-09-05T02:01:00Z'));
    }

    const refreshed = await scrimRepository.get(session.id);
    const activated = await matchPlanRepository.activateWithPlan(
      session.id,
      createSlotOrderAssignments(refreshed!),
      maps,
      SLOT_ORDER_POLICY_VERSION,
      new Date('2026-09-05T02:02:00Z'),
    );

    expect(activated).toBe(false);
    expect((await scrimRepository.get(session.id))?.status).toBe('checkin');
    expect(await matchPlanRepository.listSideAssignments(session.id)).toEqual([]);
    expect(await matchPlanRepository.listPlannedMaps(session.id)).toEqual([]);
  });

  it('activates once and persists sides plus three planned maps after all check in', async () => {
    const session = makeSession();
    await scrimRepository.create(session);

    for (const participant of session.participants) {
      await scrimRepository.checkIn(session.id, participant.playerId, new Date('2026-09-05T02:01:00Z'));
    }

    const refreshed = await scrimRepository.get(session.id);
    const assignments = createSlotOrderAssignments(refreshed!);
    const startedAt = new Date('2026-09-05T02:02:00Z');

    expect(
      await matchPlanRepository.activateWithPlan(
        session.id,
        assignments,
        maps,
        SLOT_ORDER_POLICY_VERSION,
        startedAt,
      ),
    ).toBe(true);

    expect((await scrimRepository.get(session.id))?.status).toBe('active');
    expect(await matchPlanRepository.listSideAssignments(session.id)).toEqual([
      { playerId: 'player-1', side: 'A' },
      { playerId: 'player-2', side: 'A' },
      { playerId: 'player-3', side: 'B' },
      { playerId: 'player-4', side: 'B' },
    ]);
    expect(await matchPlanRepository.listPlannedMaps(session.id)).toEqual(maps);

    expect(
      await matchPlanRepository.activateWithPlan(
        session.id,
        assignments,
        maps,
        SLOT_ORDER_POLICY_VERSION,
        new Date('2026-09-05T02:03:00Z'),
      ),
    ).toBe(false);
  });
});
