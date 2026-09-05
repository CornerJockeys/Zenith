import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RoomProvisioningPlan } from '@tm-league/room-provisioning';
import { PostgresRoomPlanRepository } from '../src/persistence/postgres-room-plan-repository.js';
import { createPool } from '../src/persistence/pool.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('Postgres room plan repository', () => {
  const pool = createPool(databaseUrl!);
  const repository = new PostgresRoomPlanRepository(pool);

  const plan: RoomProvisioningPlan = {
    planId: 'MLE:scrim:scrim-1',
    leagueId: 'MLE',
    purpose: 'scrim',
    clubId: 51617,
    roomName: 'SCRIM TEST',
    maps: [
      { key: 'BATTERY', uid: 'uid-battery' },
      { key: 'NIRVANA', uid: 'uid-nirvana' },
      { key: 'SKRRRT', uid: 'uid-skrrrt' },
    ],
    settings: {},
    region: 'ca-central',
    maxPlayers: 16,
    script: 'TrackMania/TM_Rounds_Online.Script.txt',
    scalable: false,
    password: true,
  };

  beforeAll(async () => {
    await pool.query('SELECT 1');
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE room_provisioning_plans');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('stores and reads the immutable planned snapshot', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');

    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(true);
    await expect(repository.get(plan.planId)).resolves.toEqual({
      plan,
      aggregateId: 'scrim-1',
      status: 'planned',
      createdAt,
    });
  });

  it('uses planId as an idempotency key and refuses duplicate insertion', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');

    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(true);
    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(false);

    const count = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM room_provisioning_plans WHERE plan_id = $1',
      [plan.planId],
    );
    expect(count.rows[0]?.count).toBe('1');
  });
});
