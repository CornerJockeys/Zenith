import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

// Append within the caller's state-change transaction. Never dispatch Discord
// messages here; the durable event is a fact, not delivery acknowledgment.
export async function appendLifecycleEvent(client: PoolClient, leagueId: string, topic: string, aggregateId: string, payload: unknown, occurredAt: Date): Promise<void> {
  await client.query(
    `INSERT INTO event_outbox (id, league_id, topic, aggregate_id, payload, occurred_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [randomUUID(),leagueId,topic,aggregateId,JSON.stringify(payload),occurredAt],
  );
}
