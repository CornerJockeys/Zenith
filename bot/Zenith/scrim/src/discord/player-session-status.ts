import type { PlayerSessionStatus } from '../persistence/player-session-status.js';

const safe = (value: string) => value.replace(/[^a-zA-Z0-9_.:-]/g, '?').slice(0, 120);
export function formatPlayerSessionStatus(snapshot: PlayerSessionStatus, queuesEnabled: boolean): string {
  const lines = ['**Your scrim status**', 'Coordinator snapshot — not a room, recording or result confirmation.'];
  if (!queuesEnabled) lines.push('Queue actions are currently disabled.');
  if (snapshot.truncated) lines.push('More entries exist; status is incomplete.');
  if (!snapshot.queues.length && !snapshot.sessions.length) lines.push('No current queue entry or session found for your linked identity.');
  for (const q of snapshot.queues) lines.push(`Queued: ${safe(q.queueKey)}`);
  for (const s of snapshot.sessions) {
    const state = s.status === 'forming' ? 'Forming' : s.status === 'checkin' ? 'Check-in' : s.status === 'active' ? 'Coordinator active' : s.status === 'submitted' ? 'Submitted (not a verified result)' : 'Unknown';
    lines.push(`${safe(s.queueKey)} · ${safe(s.id)} — ${state}`);
    if (s.status === 'checkin') lines.push(`Your check-in: ${s.checkedIn ? 'confirmed' : 'pending'} · ${s.readyCount}/${s.participantCount} checked in${s.readyCount === s.participantCount ? ' · activation not yet confirmed' : ''}`);
  }
  if (snapshot.sessions.length > 1) lines.push('Multiple current sessions recorded; no session has been selected for you.');
  const text = lines.join('\n');
  return text.length <= 1900 ? text : text.slice(0, 1850) + '\n… Status display truncated.';
}
