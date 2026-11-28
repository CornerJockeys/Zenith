import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';
import type {
  RoomPlanRepository,
  RoomPlanStatus,
  StoredRoomProvisioningPlan,
} from '../core/room-plan-repository.js';
import type { DatabasePool } from './pool.js';

interface RoomPlanRow {
  plan_json: RoomProvisioningPlan;
  aggregate_id: string;
  status: RoomPlanStatus;
  provider: string | null;
  provider_api_room_id: string | null;
  provider_internal_room_id: string | null;
  join_link: string | null;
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
      `SELECT plan_json, aggregate_id, status, provider,
              provider_api_room_id, provider_internal_room_id, join_link, created_at
       FROM room_provisioning_plans
       WHERE plan_id = $1`,
      [planId],
    );

    return this.toStoredPlan(result.rows[0]);
  }

  async claimProvisioning(
    planId: string,
    claimedAt: Date,
  ): Promise<StoredRoomProvisioningPlan | null> {
    const result = await this.pool.query<RoomPlanRow>(
      `UPDATE room_provisioning_plans
       SET status = 'provisioning', updated_at = $2
       WHERE plan_id = $1 AND status = 'planned'
       RETURNING plan_json, aggregate_id, status, provider,
                 provider_api_room_id, provider_internal_room_id, join_link, created_at`,
      [planId, claimedAt],
    );

    return this.toStoredPlan(result.rows[0]);
  }

  async markCreated(planId: string, room: ProvisionedRoom, at: Date): Promise<boolean> {
    const result=await this.pool.query(
      `UPDATE room_provisioning_plans SET provider=$2, provider_api_room_id=$3, provider_internal_room_id=$4, updated_at=$5
       WHERE plan_id=$1 AND status='provisioning' AND (provider IS NULL OR provider=$2) AND (provider_api_room_id IS NULL OR provider_api_room_id=$3) AND (provider_internal_room_id IS NULL OR provider_internal_room_id=$4)
       AND plan_json->>'clubId'=$6 AND $2='nadeo-club' AND $3 ~ '^[1-9][0-9]*
    const result = await this.pool.query(
      `UPDATE room_provisioning_plans
       SET status = 'ready',
           provider = $2,
           provider_api_room_id = $3,
           provider_internal_room_id = $4,
           join_link = $5,
           updated_at = $6
       WHERE plan_id = $1 AND status = 'provisioning'`,
      [
        planId,
        room.provider,
        room.apiRoomId,
        room.internalRoomId ?? null,
        room.joinLink ?? null,
        readyAt,
      ],
    );

    return result.rowCount === 1;
  }

  async markFailed(planId: string, failedAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE room_provisioning_plans
       SET status = 'failed', updated_at = $2
       WHERE plan_id = $1 AND status = 'provisioning'`,
      [planId, failedAt],
    );

    return result.rowCount === 1;
  }

  private toStoredPlan(row: RoomPlanRow | undefined): StoredRoomProvisioningPlan | null {
    if (!row) return null;

    return {
      plan: row.plan_json,
      aggregateId: row.aggregate_id,
      status: row.status,
      provider: row.provider ?? undefined,
      providerApiRoomId: row.provider_api_room_id ?? undefined,
      providerInternalRoomId: row.provider_internal_room_id ?? undefined,
      joinLink: row.join_link ?? undefined,
      createdAt: row.created_at,
    };
  }
}
`,
      [planId,room.provider,room.apiRoomId,room.internalRoomId??null,at,String(room.clubId)]);
    return result.rowCount===1;
  }
  async markUncertain(planId: string, at: Date): Promise<boolean> {
    const r=await this.pool.query("UPDATE room_provisioning_plans SET status='uncertain',updated_at=$2 WHERE plan_id=$1 AND status='provisioning'",[planId,at]);
    return r.rowCount===1;
  }
  async claimRecovery(planId: string, at: Date): Promise<StoredRoomProvisioningPlan|null> {
    const r=await this.pool.query<RoomPlanRow>(`UPDATE room_provisioning_plans SET status='provisioning',updated_at=$2
     WHERE plan_id=$1 AND status='uncertain' AND provider='nadeo-club' AND provider_api_room_id IS NOT NULL
     RETURNING plan_json,aggregate_id,status,provider,provider_api_room_id,provider_internal_room_id,join_link,created_at`,[planId,at]);
    return this.toStoredPlan(r.rows[0]);
  }

  async markReady(planId: string, room: ProvisionedRoom, readyAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE room_provisioning_plans
       SET status = 'ready',
           provider = $2,
           provider_api_room_id = $3,
           provider_internal_room_id = $4,
           join_link = $5,
           updated_at = $6
       WHERE plan_id = $1 AND status = 'provisioning' AND (provider IS NULL OR provider=$2) AND (provider_api_room_id IS NULL OR provider_api_room_id=$3) AND (provider_internal_room_id IS NULL OR provider_internal_room_id=$4)`,
      [
        planId,
        room.provider,
        room.apiRoomId,
        room.internalRoomId ?? null,
        room.joinLink ?? null,
        readyAt,
      ],
    );

    return result.rowCount === 1;
  }

  async markFailed(planId: string, failedAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE room_provisioning_plans
       SET status = 'failed', updated_at = $2
       WHERE plan_id = $1 AND status = 'provisioning'`,
      [planId, failedAt],
    );

    return result.rowCount === 1;
  }

  private toStoredPlan(row: RoomPlanRow | undefined): StoredRoomProvisioningPlan | null {
    if (!row) return null;

    return {
      plan: row.plan_json,
      aggregateId: row.aggregate_id,
      status: row.status,
      provider: row.provider ?? undefined,
      providerApiRoomId: row.provider_api_room_id ?? undefined,
      providerInternalRoomId: row.provider_internal_room_id ?? undefined,
      joinLink: row.join_link ?? undefined,
      createdAt: row.created_at,
    };
  }
}
