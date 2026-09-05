import type { RoomProvisioningPlan } from '@tm-league/room-provisioning';
import type {
  RoomPlanRepository,
  StoredRoomProvisioningPlan,
} from '../core/room-plan-repository.js';
import type { DatabasePool } from './pool.js';

interface RoomPlanRow {
  plan_json: RoomProvisioningPlan;
  aggregate_id: string;
  status: 'planned';
  created_at: Date;
}

export class PostgresRoomPlanRepository implements RoomPlanRepository {
  constructor(private readonly pool: DatabasePool) {}

  async savePlanned(
    plan: RoomProvisioningPlan,
    aggregateId: string,
    createdAt: Date,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO room_provisioning_plans
        (plan_id, league_id, purpose, aggregate_id, status, plan_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'planned', $5::jsonb, $6, $6)
       ON CONFLICT (plan_id) DO NOTHING`,
      [plan.planId, plan.leagueId, plan.purpose, aggregateId, JSON.stringify(plan), createdAt],
    );

    return result.rowCount === 1;
  }

  async get(planId: string): Promise<StoredRoomProvisioningPlan | null> {
    const result = await this.pool.query<RoomPlanRow>(
      `SELECT plan_json, aggregate_id, status, created_at
       FROM room_provisioning_plans
       WHERE plan_id = $1`,
      [planId],
    );

    const row = result.rows[0];
    if (!row) return null;

    return {
      plan: row.plan_json,
      aggregateId: row.aggregate_id,
      status: row.status,
      createdAt: row.created_at,
    };
  }
}
