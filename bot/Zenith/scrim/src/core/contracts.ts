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
} from './types.js';

export interface QueueRepository {
  readonly lifecycleEventsAtomic?: boolean;
  enqueue(entry: QueueEntry): Promise<void>;
  remove(entryId: QueueEntryId, leftAt: Date): Promise<boolean>;
  listActive(leagueId: LeagueId, queueKey: string): Promise<QueueEntry[]>;
}

export interface ScrimRepository {
  readonly lifecycleEventsAtomic?: boolean;
  create(session: ScrimSession): Promise<void>;
  formFromQueue(
    leagueId: LeagueId,
    queueKey: string,
    queueSize: number,
    scrimId: ScrimId,
    formedAt: Date,
    // Observe the bounded FIFO selection inside the formation transaction.
    // No additional database read; callers must not treat it as a live count.
    observeSelection?: (entryIds: readonly QueueEntryId[]) => void,
  ): Promise<ScrimSession | null>;
  get(scrimId: ScrimId): Promise<ScrimSession | null>;
  // Return the sole check-in session; reject ambiguity rather than selecting a newest session.
  findCurrentByPlayer(leagueId: LeagueId, playerId: PlayerId): Promise<ScrimSession | null>;
  listCheckinBefore(leagueId: LeagueId, before: Date): Promise<ScrimSession[]>;
  cancelCheckin(scrimId: ScrimId, cancelledAt: Date, expired?: boolean): Promise<boolean>;
  setStatus(scrimId: ScrimId, status: ScrimStatus, at: Date): Promise<void>;
  checkIn(scrimId: ScrimId, playerId: PlayerId, checkedInAt: Date): Promise<boolean>;
}

export interface EligibilityRepository {
  add(adjustment: EligibilityAdjustment): Promise<void>;
  getPoints(leagueId: LeagueId, playerId: PlayerId): Promise<number>;
}

export interface RatingRepository {
  record(event: RatingEvent): Promise<void>;
}

export interface DomainEvent {
  id: string;
  leagueId: LeagueId;
  topic: string;
  aggregateId: string | null;
  payload: unknown;
  occurredAt: Date;
}

export interface EventOutbox {
  publish(event: DomainEvent): Promise<void>;
}
