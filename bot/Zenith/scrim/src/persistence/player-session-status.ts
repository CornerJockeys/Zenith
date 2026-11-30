import type { DatabasePool } from './pool.js';

// Coordinator-local, read-only snapshot. This is not a backend admission,
// recording, room readiness or competitive result decision.
export interface PlayerSessionStatus {
  queues: { queueKey: string; joinedAt: Date }[];
  sessions: { id: string; queueKey: string; status: string; checkedIn: boolean; readyCount: number; participantCount: number }[];
  truncated: boolean;
}

export async function readPlayerSessionStatus(pool: DatabasePool, leagueId: string, playerId: string, discordId: string): Promise<PlayerSessionStatus> {
  const result = await pool.query<{
    kind: 'queue' | 'session'; id: string; queue_key: string; at: Date;
    status: string | null; checked_in: boolean | null; ready_count: number | null; participant_count: number | null;
  }>(`
    WITH own_queues AS (
      SELECT id, queue_key, joined_at
      FROM queue_entries
      WHERE league_id = $1 AND player_id = $2 AND discord_user_id = $3 AND left_at IS NULL
      ORDER BY joined_at, id LIMIT 11
    ), own_sessions AS (
      SELECT ss.id, ss.queue_key, ss.created_at, ss.status::text AS status,
        (sp.checked_in_at IS NOT NULL) AS checked_in
      FROM scrim_sessions ss JOIN scrim_participants sp ON sp.scrim_id = ss.id
      WHERE ss.league_id = $1 AND sp.player_id = $2 AND sp.discord_user_id = $3
        AND ss.status IN ('forming', 'checkin', 'active', 'submitted')
      ORDER BY ss.created_at DESC, ss.id DESC LIMIT 11
    )
    SELECT 'queue' AS kind, q.id, q.queue_key, q.joined_at AS at,
      NULL::text AS status, NULL::boolean AS checked_in, NULL::int AS ready_count, NULL::int AS participant_count
    FROM own_queues q
    UNION ALL
    SELECT 'session', s.id, s.queue_key, s.created_at, s.status, s.checked_in,
      (SELECT count(*)::int FROM scrim_participants p WHERE p.scrim_id = s.id AND p.checked_in_at IS NOT NULL),
      (SELECT count(*)::int FROM scrim_participants p WHERE p.scrim_id = s.id)
    FROM own_sessions s
    ORDER BY kind, at, id
  `, [leagueId, playerId, discordId]);
  const queues = result.rows.filter(r => r.kind === 'queue');
  const sessions = result.rows.filter(r => r.kind === 'session');
  return {
    queues: queues.slice(0, 10).map(r => ({queueKey: r.queue_key, joinedAt: r.at})),
    sessions: sessions.slice(0, 10).map(r => ({id: r.id, queueKey: r.queue_key, status: r.status!, checkedIn: r.checked_in === true, readyCount: r.ready_count!, participantCount: r.participant_count!})),
    truncated: queues.length > 10 || sessions.length > 10,
  };
}
