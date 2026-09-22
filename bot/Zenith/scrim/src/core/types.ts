export type LeagueId = string;
export type PlayerId = string;
export type ScrimId = string;
export type QueueEntryId = string;
export type RatingSystemId = string;

export type ScrimStatus =
  | 'forming'
  | 'checkin'
  | 'active'
  | 'submitted'
  | 'verified'
  | 'cancelled';

export interface QueueEntry {
  id: QueueEntryId;
  leagueId: LeagueId;
  queueKey: string;
  playerId: PlayerId;
  discordUserId: string;
  joinedAt: Date;
}

export interface ScrimParticipant {
  playerId: PlayerId;
  discordUserId: string;
  slot: number;
  checkedInAt: Date | null;
}

export interface ScrimSession {
  id: ScrimId;
  leagueId: LeagueId;
  queueKey: string;
  status: ScrimStatus;
  participants: ScrimParticipant[];
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface EligibilityAdjustment {
  leagueId: LeagueId;
  playerId: PlayerId;
  scrimId: ScrimId | null;
  pointsDelta: number;
  reason: string;
  occurredAt: Date;
}

export interface RatingChange {
  playerId: PlayerId;
  ratingBefore: number;
  ratingAfter: number;
  delta: number;
}

export interface RatingEvent {
  id: string;
  leagueId: LeagueId;
  scrimId: ScrimId | null;
  ratingSystem: RatingSystemId;
  policyVersion: string;
  changes: RatingChange[];
  occurredAt: Date;
}
