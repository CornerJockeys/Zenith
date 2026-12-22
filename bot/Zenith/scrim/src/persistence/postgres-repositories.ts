import type {
  EligibilityRepository,
  EventOutbox,
  QueueRepository,
  RatingRepository,
  ScrimRepository,
} from '../core/contracts.js';
import type {
  EligibilityAdjustment,
  LeagueId,
  PlayerId,
  QueueEntry,
  QueueEntryId,
  RatingEvent,
  ScrimId,
  ScrimSession,
  ScrimStatus,
} from '../core/types.js';
import type { DatabasePool } from './pool.js';
import { appendLifecycleEvent } from './lifecycle-outbox.js';

export class PostgresQueueRepository implements QueueRepository {
  readonly lifecycleEventsAtomic = true;
  constructor(private readonly pool: DatabasePool) {}

  async enqueue(entry: QueueEntry): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Same league-wide formation lock: the preflight read in QueueService is
      // advisory, not sufficient to serialize competing inserts.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('zenith:scrim:formation'), hashtext($1))", [entry.leagueId]);
      const duplicate = await client.query(
        'SELECT 1 FROM queue_entries WHERE league_id=$1 AND queue_key=$2 AND player_id=$3 AND left_at IS NULL',
        [entry.leagueId, entry.queueKey, entry.playerId],
      );
      if (duplicate.rowCount) throw new Error('Player is already queued in this queue.');
      const live = await client.query(
        "SELECT 1 FROM scrim_sessions s JOIN scrim_participants p ON p.scrim_id=s.id WHERE s.league_id=$1 AND s.queue_key=$2 AND p.player_id=$3 AND s.status IN ('forming','checkin','active') LIMIT 1",
        [entry.leagueId, entry.queueKey, entry.playerId],
      );
      if (live.rowCount) throw new Error('Player already has a live scrim in this queue.');
      await client.query(
        `INSERT INTO queue_entries
          (id, league_id, queue_key, player_id, discord_user_id, joined_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [entry.id, entry.leagueId, entry.queueKey, entry.playerId, entry.discordUserId, entry.joinedAt],
      );
      await appendLifecycleEvent(client,entry.leagueId,'queue.joined',entry.id,{queueKey:entry.queueKey,playerId:entry.playerId,discordUserId:entry.discordUserId},entry.joinedAt);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async remove(entryId: QueueEntryId, leftAt: Date): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{league_id:string;queue_key:string;player_id:string}>(
        `UPDATE queue_entries SET left_at = $2
         WHERE id = $1 AND left_at IS NULL RETURNING league_id,queue_key,player_id`,[entryId,leftAt]);
      const row=result.rows[0];
      if(row) await appendLifecycleEvent(client,row.league_id,'queue.left',entryId,{queueKey:row.queue_key,playerId:row.player_id},leftAt);
      await client.query('COMMIT');
      return Boolean(row);
    } catch(error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async listActive(leagueId: LeagueId, queueKey: string): Promise<QueueEntry[]> {
    const result = await this.pool.query<{
      id: string;
      league_id: string;
      queue_key: string;
      player_id: string;
      discord_user_id: string;
      joined_at: Date;
    }>(
      `SELECT id, league_id, queue_key, player_id, discord_user_id, joined_at
       FROM queue_entries
       WHERE league_id = $1 AND queue_key = $2 AND left_at IS NULL
       ORDER BY joined_at ASC, id ASC`,
      [leagueId, queueKey],
    );

    return result.rows.map((row) => ({
      id: row.id,
      leagueId: row.league_id,
      queueKey: row.queue_key,
      playerId: row.player_id,
      discordUserId: row.discord_user_id,
      joinedAt: row.joined_at,
    }));
  }
}

export class PostgresScrimRepository implements ScrimRepository {
  readonly lifecycleEventsAtomic = true;
  constructor(private readonly pool: DatabasePool) {}

  async create(session: ScrimSession): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO scrim_sessions
          (id, league_id, queue_key, status, created_at, started_at, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          session.id,
          session.leagueId,
          session.queueKey,
          session.status,
          session.createdAt,
          session.startedAt,
          session.completedAt,
        ],
      );

      for (const participant of session.participants) {
        await client.query(
          `INSERT INTO scrim_participants
            (scrim_id, player_id, discord_user_id, slot, checked_in_at, joined_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            session.id,
            participant.playerId,
            participant.discordUserId,
            participant.slot,
            participant.checkedInAt,
            session.createdAt,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async formFromQueue(
    leagueId: LeagueId,
    queueKey: string,
    queueSize: number,
    scrimId: ScrimId,
    formedAt: Date,
    observeSelection?: (entryIds: readonly QueueEntryId[]) => void,
  ): Promise<ScrimSession | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query("SELECT pg_advisory_xact_lock(hashtext('zenith:scrim:formation'), hashtext($1))", [leagueId]);

      const queued = await client.query<{
        id: string;
        player_id: string;
        discord_user_id: string;
        joined_at: Date;
      }>(
        `SELECT id, player_id, discord_user_id, joined_at
         FROM queue_entries
         WHERE league_id = $1 AND queue_key = $2 AND left_at IS NULL
         ORDER BY joined_at ASC, id ASC
         LIMIT $3
         FOR UPDATE`,
        [leagueId, queueKey, queueSize],
      );

      observeSelection?.(queued.rows.map(row => row.id));
      if (queued.rows.length < queueSize) {
        await client.query('COMMIT');
        return null;
      }

      // Preserve queue order and other queue memberships. If the selected
      // field contains a duplicate or a live participant, do not form it.
      const playerIds = queued.rows.map(row => row.player_id);
      const occupied = await client.query(
        "SELECT 1 FROM scrim_participants p JOIN scrim_sessions s ON s.id=p.scrim_id WHERE s.league_id=$1 AND p.player_id=ANY($2::text[]) AND s.status IN ('forming','checkin','active') LIMIT 1",
        [leagueId, playerIds],
      );
      if (new Set(playerIds).size !== playerIds.length || occupied.rowCount) {
        await client.query('COMMIT');
        return null;
      }

      await client.query(
        `INSERT INTO scrim_sessions
          (id, league_id, queue_key, status, created_at, started_at, completed_at)
         VALUES ($1, $2, $3, 'checkin', $4, NULL, NULL)`,
        [scrimId, leagueId, queueKey, formedAt],
      );

      for (const [index, row] of queued.rows.entries()) {
        await client.query(
          `INSERT INTO scrim_participants
            (scrim_id, player_id, discord_user_id, slot, checked_in_at, joined_at)
           VALUES ($1, $2, $3, $4, NULL, $5)`,
          [scrimId, row.player_id, row.discord_user_id, index + 1, formedAt],
        );
      }

      await client.query(
        `UPDATE queue_entries
         SET left_at = $2
         WHERE id = ANY($1::text[]) AND left_at IS NULL`,
        [queued.rows.map((row) => row.id), formedAt],
      );

      await appendLifecycleEvent(client,leagueId,'scrim.formed',scrimId,{queueKey,playerIds},formedAt);
      await client.query('COMMIT');

      return {
        id: scrimId,
        leagueId,
        queueKey,
        status: 'checkin',
        participants: queued.rows.map((row, index) => ({
          playerId: row.player_id,
          discordUserId: row.discord_user_id,
          slot: index + 1,
          checkedInAt: null,
        })),
        createdAt: formedAt,
        startedAt: null,
        completedAt: null,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async get(scrimId: ScrimId): Promise<ScrimSession | null> {
    const sessionResult = await this.pool.query<{
      id: string;
      league_id: string;
      queue_key: string;
      status: ScrimStatus;
      created_at: Date;
      started_at: Date | null;
      completed_at: Date | null;
    }>(
      `SELECT id, league_id, queue_key, status, created_at, started_at, completed_at
       FROM scrim_sessions
       WHERE id = $1`,
      [scrimId],
    );

    const session = sessionResult.rows[0];
    if (!session) return null;

    const participantsResult = await this.pool.query<{
      player_id: string;
      discord_user_id: string;
      slot: number;
      checked_in_at: Date | null;
    }>(
      `SELECT player_id, discord_user_id, slot, checked_in_at
       FROM scrim_participants
       WHERE scrim_id = $1
       ORDER BY slot ASC`,
      [scrimId],
    );

    return {
      id: session.id,
      leagueId: session.league_id,
      queueKey: session.queue_key,
      status: session.status,
      participants: participantsResult.rows.map((row) => ({
        playerId: row.player_id,
        discordUserId: row.discord_user_id,
        slot: row.slot,
        checkedInAt: row.checked_in_at,
      })),
      createdAt: session.created_at,
      startedAt: session.started_at,
      completedAt: session.completed_at,
    };
  }

  async findCurrentByPlayer(leagueId: LeagueId, playerId: PlayerId): Promise<ScrimSession | null> {
    const result = await this.pool.query<{ scrim_id: string }>(
      `SELECT sp.scrim_id
       FROM scrim_participants sp
       JOIN scrim_sessions ss ON ss.id = sp.scrim_id
       WHERE ss.league_id = $1
         AND sp.player_id = $2
         AND ss.status = 'checkin'
       ORDER BY ss.created_at DESC, ss.id DESC
       LIMIT 2`,
      [leagueId, playerId],
    );

    if (result.rows.length > 1) throw new Error('Multiple scrims are accepting your check-in. Contact staff; no check-in was changed.');
    const scrimId = result.rows[0]?.scrim_id;
    return scrimId ? this.get(scrimId) : null;
  }

  async listCheckinBefore(leagueId: LeagueId, before: Date): Promise<ScrimSession[]> {
    const result = await this.pool.query<{ id: string }>(
      `SELECT id
       FROM scrim_sessions
       WHERE league_id = $1 AND status = 'checkin' AND created_at <= $2
       ORDER BY created_at ASC, id ASC`,
      [leagueId, before],
    );

    const sessions = await Promise.all(result.rows.map((row) => this.get(row.id)));
    return sessions.filter((session): session is ScrimSession => session !== null);
  }

  async cancelCheckin(scrimId: ScrimId, cancelledAt: Date, expired = false): Promise<boolean> {
    const client=await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result=await client.query<{league_id:string}>(
        `UPDATE scrim_sessions SET status='cancelled', completed_at=COALESCE(completed_at,$2)
         WHERE id=$1 AND status='checkin' RETURNING league_id`,[scrimId,cancelledAt]);
      const row=result.rows[0];
      if(row){
        const field=await client.query<{player_id:string;checked_in_at:Date|null}>(
          'SELECT player_id,checked_in_at FROM scrim_participants WHERE scrim_id=$1 ORDER BY slot',[scrimId]);
        await appendLifecycleEvent(client,row.league_id,expired?'scrim.checkin_expired':'scrim.checkin_cancelled',scrimId,{
          checkedInPlayerIds:field.rows.filter(p=>p.checked_in_at!==null).map(p=>p.player_id),
          missingPlayerIds:field.rows.filter(p=>p.checked_in_at===null).map(p=>p.player_id),
        },cancelledAt);
      }
      await client.query('COMMIT');
      return Boolean(row);
    } catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  }

  async setStatus(scrimId: ScrimId, status: ScrimStatus, at: Date): Promise<void> {
    const startedAt = status === 'active' ? at : null;
    const completedAt = status === 'verified' || status === 'cancelled' ? at : null;

    await this.pool.query(
      `UPDATE scrim_sessions
       SET status = $2,
           started_at = COALESCE(started_at, $3),
           completed_at = COALESCE(completed_at, $4)
       WHERE id = $1`,
      [scrimId, status, startedAt, completedAt],
    );
  }

  async checkIn(scrimId: ScrimId, playerId: PlayerId, checkedInAt: Date): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Same session row lock as activation and cancellation.
      const session = await client.query<{league_id:string}>("SELECT league_id FROM scrim_sessions WHERE id=$1 AND status='checkin' FOR UPDATE", [scrimId]);
      if (session.rowCount !== 1) { await client.query('COMMIT'); return false; }
      const updated = await client.query(
        `UPDATE scrim_participants SET checked_in_at = $3
         WHERE scrim_id = $1 AND player_id = $2 AND checked_in_at IS NULL RETURNING player_id`,
        [scrimId, playerId, checkedInAt],
      );
      if(updated.rowCount===1) await appendLifecycleEvent(client,session.rows[0]!.league_id,'scrim.checked_in',scrimId,{playerId},checkedInAt);
      await client.query('COMMIT');
      return updated.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
}

export class PostgresEligibilityRepository implements EligibilityRepository {
  constructor(private readonly pool: DatabasePool) {}

  async add(adjustment: EligibilityAdjustment): Promise<void> {
    const sourceId = adjustment.scrimId
      ? `${adjustment.scrimId}:${adjustment.reason}`
      : null;

    await this.pool.query(
      `INSERT INTO eligibility_ledger
        (league_id, player_id, scrim_id, points_delta, reason, source_type, source_id, occurred_at)
       VALUES ($1, $2, $3, $4, $5, 'scrim', $6, $7)
       ON CONFLICT DO NOTHING`,
      [
        adjustment.leagueId,
        adjustment.playerId,
        adjustment.scrimId,
        adjustment.pointsDelta,
        adjustment.reason,
        sourceId,
        adjustment.occurredAt,
      ],
    );
  }

  async getPoints(leagueId: LeagueId, playerId: PlayerId): Promise<number> {
    const result = await this.pool.query<{ points: string }>(
      `SELECT COALESCE(SUM(points_delta), 0)::text AS points
       FROM eligibility_ledger
       WHERE league_id = $1 AND player_id = $2`,
      [leagueId, playerId],
    );

    return Number(result.rows[0]?.points ?? 0);
  }
}

export class PostgresRatingRepository implements RatingRepository {
  constructor(private readonly pool: DatabasePool) {}

  async record(event: RatingEvent): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO rating_events
          (id, league_id, scrim_id, rating_system, policy_version, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          event.id,
          event.leagueId,
          event.scrimId,
          event.ratingSystem,
          event.policyVersion,
          event.occurredAt,
        ],
      );

      for (const change of event.changes) {
        await client.query(
          `INSERT INTO rating_event_entries
            (rating_event_id, player_id, rating_before, rating_after, delta)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            event.id,
            change.playerId,
            change.ratingBefore,
            change.ratingAfter,
            change.delta,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

export class PostgresEventOutbox implements EventOutbox {
  constructor(private readonly pool: DatabasePool) {}

  async publish(event: Parameters<EventOutbox['publish']>[0]): Promise<void> {
    await this.pool.query(
      `INSERT INTO event_outbox
        (id, league_id, topic, aggregate_id, payload, occurred_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        event.id,
        event.leagueId,
        event.topic,
        event.aggregateId,
        JSON.stringify(event.payload),
        event.occurredAt,
      ],
    );
  }
}
