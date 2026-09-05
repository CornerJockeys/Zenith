import { randomUUID } from 'node:crypto';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import type { EventOutbox, QueueRepository, ScrimRepository } from './contracts.js';
import type { LeagueId, PlayerId, QueueEntry, ScrimSession } from './types.js';

export interface QueueServiceDeps {
  queueRepository: QueueRepository;
  scrimRepository: ScrimRepository;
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

  constructor(private readonly deps: QueueServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => randomUUID());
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

    const active = await this.deps.queueRepository.listActive(input.leagueId, input.queueKey);
    if (active.length < TM_SCRIM_RULES.queueSize) {
      return { entry, formedScrim: null };
    }

    const selected = [...active]
      .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime())
      .slice(0, TM_SCRIM_RULES.queueSize);

    const formedAt = this.now();
    const scrim: ScrimSession = {
      id: this.newId(),
      leagueId: input.leagueId,
      queueKey: input.queueKey,
      status: 'checkin',
      participants: selected.map((queued, index) => ({
        playerId: queued.playerId,
        discordUserId: queued.discordUserId,
        slot: index + 1,
        checkedInAt: null,
      })),
      createdAt: formedAt,
      startedAt: null,
      completedAt: null,
    };

    await this.deps.scrimRepository.create(scrim);
    for (const queued of selected) {
      await this.deps.queueRepository.remove(queued.id, formedAt);
    }
    await this.deps.outbox.publish({
      id: this.newId(),
      leagueId: input.leagueId,
      topic: 'scrim.formed',
      aggregateId: scrim.id,
      payload: {
        queueKey: input.queueKey,
        playerIds: scrim.participants.map((participant) => participant.playerId),
      },
      occurredAt: formedAt,
    });

    return { entry, formedScrim: scrim };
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
      await this.deps.scrimRepository.setStatus(scrimId, 'active', checkedInAt);
      await this.deps.outbox.publish({
        id: this.newId(),
        leagueId: updated.leagueId,
        topic: 'scrim.started',
        aggregateId: scrimId,
        payload: { playerIds: updated.participants.map((participant) => participant.playerId) },
        occurredAt: checkedInAt,
      });
      return { ...updated, status: 'active', startedAt: checkedInAt };
    }

    return updated;
  }
}
