import { randomUUID } from 'node:crypto';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import type { EventOutbox, QueueRepository, ScrimRepository } from './contracts.js';
import {
  createSlotOrderAssignments,
  SLOT_ORDER_POLICY_VERSION,
  type MatchPlanRepository,
} from './match-plan.js';
import type { LeagueId, PlayerId, QueueEntry, ScrimSession } from './types.js';

export interface QueueServiceDeps {
  queueRepository: QueueRepository;
  scrimRepository: ScrimRepository;
  matchPlanRepository?: MatchPlanRepository;
  outbox: EventOutbox;
  now?: () => Date;
  newId?: () => string;
}

export interface JoinQueueInput {
  leagueId: LeagueId;
  queueKey: string;
  playerId: PlayerId;
  discordUserId: string;
}

export interface QueueJoinResult {
  entry: QueueEntry;
  formedScrim: ScrimSession | null;
}

export class QueueService {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly matchPlanRepository: MatchPlanRepository;

  constructor(private readonly deps: QueueServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => randomUUID());
    this.matchPlanRepository = deps.matchPlanRepository ?? {
      activateWithSides: async (scrimId, _assignments, _policyVersion, startedAt) => {
        const current = await deps.scrimRepository.get(scrimId);
        if (!current || current.status !== 'checkin') return false;
        await deps.scrimRepository.setStatus(scrimId, 'active', startedAt);
        return true;
      },
      listSideAssignments: async () => [],
    };
  }

  async join(input: JoinQueueInput): Promise<QueueJoinResult> {
    const activeBefore = await this.deps.queueRepository.listActive(input.leagueId, input.queueKey);
    const duplicate = activeBefore.find((entry) => entry.playerId === input.playerId);
    if (duplicate) {
      throw new Error(`Player ${input.playerId} is already queued in ${input.queueKey}`);
    }

    const joinedAt = this.now();
    const entry: QueueEntry = {
      id: this.newId(),
      leagueId: input.leagueId,
      queueKey: input.queueKey,
      playerId: input.playerId,
      discordUserId: input.discordUserId,
      joinedAt,
    };

    await this.deps.queueRepository.enqueue(entry);
    await this.deps.outbox.publish({
      id: this.newId(),
      leagueId: input.leagueId,
      topic: 'queue.joined',
      aggregateId: entry.id,
      payload: {
        queueKey: input.queueKey,
        playerId: input.playerId,
        discordUserId: input.discordUserId,
      },
      occurredAt: joinedAt,
    });

    const formedAt = this.now();
    const formedScrim = await this.deps.scrimRepository.formFromQueue(
      input.leagueId,
      input.queueKey,
      TM_SCRIM_RULES.queueSize,
      this.newId(),
      formedAt,
    );

    if (formedScrim) {
      await this.deps.outbox.publish({
        id: this.newId(),
        leagueId: input.leagueId,
        topic: 'scrim.formed',
        aggregateId: formedScrim.id,
        payload: {
          queueKey: input.queueKey,
          playerIds: formedScrim.participants.map((participant) => participant.playerId),
        },
        occurredAt: formedAt,
      });
    }

    return { entry, formedScrim };
  }

  async leave(leagueId: LeagueId, queueKey: string, playerId: PlayerId): Promise<boolean> {
    const active = await this.deps.queueRepository.listActive(leagueId, queueKey);
    const entry = active.find((queued) => queued.playerId === playerId);
    if (!entry) return false;

    const leftAt = this.now();
    await this.deps.queueRepository.remove(entry.id, leftAt);
    await this.deps.outbox.publish({
      id: this.newId(),
      leagueId,
      topic: 'queue.left',
      aggregateId: entry.id,
      payload: { queueKey, playerId },
      occurredAt: leftAt,
    });
    return true;
  }

  async checkInCurrent(leagueId: LeagueId, playerId: PlayerId): Promise<ScrimSession> {
    const scrim = await this.deps.scrimRepository.findCurrentByPlayer(leagueId, playerId);
    if (!scrim) {
      throw new Error(`Player ${playerId} does not have a current scrim`);
    }
    return this.checkIn(scrim.id, playerId);
  }

  async checkIn(scrimId: string, playerId: PlayerId): Promise<ScrimSession> {
    const scrim = await this.deps.scrimRepository.get(scrimId);
    if (!scrim) throw new Error(`Scrim ${scrimId} was not found`);
    if (scrim.status !== 'checkin') {
      throw new Error(`Scrim ${scrimId} is not accepting check-ins`);
    }
    const existingParticipant = scrim.participants.find((participant) => participant.playerId === playerId);
    if (!existingParticipant) {
      throw new Error(`Player ${playerId} is not a participant in scrim ${scrimId}`);
    }
    if (existingParticipant.checkedInAt) return scrim;

    const checkedInAt = this.now();
    await this.deps.scrimRepository.checkIn(scrimId, playerId, checkedInAt);

    const updated = await this.deps.scrimRepository.get(scrimId);
    if (!updated) throw new Error(`Scrim ${scrimId} disappeared after check-in`);

    await this.deps.outbox.publish({
      id: this.newId(),
      leagueId: updated.leagueId,
      topic: 'scrim.checked_in',
      aggregateId: scrimId,
      payload: { playerId },
      occurredAt: checkedInAt,
    });

    if (updated.participants.every((participant) => participant.checkedInAt !== null)) {
      const assignments = createSlotOrderAssignments(updated);
      const activated = await this.matchPlanRepository.activateWithSides(
        scrimId,
        assignments,
        SLOT_ORDER_POLICY_VERSION,
        checkedInAt,
      );

      if (activated) {
        await this.deps.outbox.publish({
          id: this.newId(),
          leagueId: updated.leagueId,
          topic: 'scrim.started',
          aggregateId: scrimId,
          payload: {
            playerIds: updated.participants.map((participant) => participant.playerId),
            sideAssignments: assignments,
            sideAssignmentPolicy: SLOT_ORDER_POLICY_VERSION,
          },
          occurredAt: checkedInAt,
        });
        return { ...updated, status: 'active', startedAt: checkedInAt };
      }

      const current = await this.deps.scrimRepository.get(scrimId);
      return current ?? updated;
    }

    return updated;
  }

  async cancelExpiredCheckins(leagueId: LeagueId, timeoutMs: number): Promise<ScrimSession[]> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Check-in timeout must be a positive duration');
    }

    const cancelledAt = this.now();
    const cutoff = new Date(cancelledAt.getTime() - timeoutMs);
    const expired = await this.deps.scrimRepository.listCheckinBefore(leagueId, cutoff);
    const cancelled: ScrimSession[] = [];

    for (const scrim of expired) {
      const wonCancellation = await this.deps.scrimRepository.cancelCheckin(scrim.id, cancelledAt);
      if (!wonCancellation) continue;

      const checkedInPlayerIds = scrim.participants
        .filter((participant) => participant.checkedInAt !== null)
        .map((participant) => participant.playerId);
      const missingPlayerIds = scrim.participants
        .filter((participant) => participant.checkedInAt === null)
        .map((participant) => participant.playerId);

      await this.deps.outbox.publish({
        id: this.newId(),
        leagueId,
        topic: 'scrim.checkin_expired',
        aggregateId: scrim.id,
        payload: {
          checkedInPlayerIds,
          missingPlayerIds,
          timeoutMs,
        },
        occurredAt: cancelledAt,
      });

      cancelled.push({ ...scrim, status: 'cancelled', completedAt: cancelledAt });
    }

    return cancelled;
  }
}
