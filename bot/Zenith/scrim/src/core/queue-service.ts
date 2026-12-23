import type { DevelopmentQueueConfig } from '../config/development-queue.js';
import {plannedRoomEvent,readyRoomEvent,failedRoomEvent} from "./room-event-payload.js";
import { randomUUID } from 'node:crypto';
import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';
import { TM_SCRIM_MAPS } from '../generated/scrim-maps.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import type { EventOutbox, QueueRepository, ScrimRepository } from './contracts.js';
import {
  selectScrimMaps,
  type MapHistoryRepository,
  type ScrimMapCandidate,
} from './map-selection.js';
import {
  createSlotOrderAssignments,
  SLOT_ORDER_POLICY_VERSION,
  type MatchPlanRepository,
  type PlannedScrimMap,
  type SideAssignment,
} from './match-plan.js';
import type { RoomPlanRepository } from './room-plan-repository.js';
import type { LeagueId, PlayerId, QueueEntry, ScrimSession } from './types.js';

export type ScrimRoomPlanFactory = (
  session: ScrimSession,
  maps: readonly PlannedScrimMap[],
) => RoomProvisioningPlan;

export type ScrimRoomPlanExecutor = (planId: string) => Promise<ProvisionedRoom | null>;

export type ScrimAdmissionCheck = (leagueId: LeagueId, queueKey: string, participants: readonly {playerId:PlayerId;discordUserId:string}[]) => Promise<void>;

export type PreparedScrimPlan = {assignments:SideAssignment[];maps:PlannedScrimMap[];policyVersion:string};
export type PrepareScrimActivation = (session:ScrimSession,selectMaps:()=>Promise<PlannedScrimMap[]>)=>Promise<PreparedScrimPlan|null>;
export type ScrimOperationalState = 'enabled'|'paused'|'disabled';
export interface QueueServiceDeps {
  operationalState?: (leagueId:LeagueId)=>Promise<ScrimOperationalState>;
  // Explicit test-only configuration; not wired into production composition.
  developmentQueue?: DevelopmentQueueConfig;
  prepareActivation?:PrepareScrimActivation;
  // Inject the canonical admission boundary at the application composition root.
  admissionCheck?: ScrimAdmissionCheck;
  queueRepository: QueueRepository;
  scrimRepository: ScrimRepository;
  matchPlanRepository?: MatchPlanRepository;
  mapHistoryRepository?: MapHistoryRepository;
  roomPlanFactory?: ScrimRoomPlanFactory;
  roomPlanRepository?: RoomPlanRepository;
  roomPlanExecutor?: ScrimRoomPlanExecutor;
  outbox: EventOutbox;
  now?: () => Date;
  newId?: () => string;
  random?: () => number;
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
  // Snapshot of the next FIFO field, only if this exact entry was selected.
  queueProgress: { players: number; capacity: number } | null;
}

export class QueueService {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly random: () => number;
  private readonly matchPlanRepository: MatchPlanRepository;
  private readonly mapHistoryRepository: MapHistoryRepository;

  constructor(private readonly deps: QueueServiceDeps) {
    if(deps.developmentQueue?.ffa&&(!deps.prepareActivation||!deps.matchPlanRepository))throw Error('FFA requires registered activation and durable match plans');
    if(deps.developmentQueue&&(deps.roomPlanFactory||deps.roomPlanExecutor))throw Error('Development queue requires manual rooms');
    if (deps.roomPlanFactory && !deps.roomPlanRepository) {
      throw new Error('roomPlanRepository is required when roomPlanFactory is configured');
    }
    if (deps.matchPlanRepository?.lifecycleEventsAtomic && deps.roomPlanFactory) {
      throw new Error('Atomic manual-room activation events cannot be used with an automatic room factory');
    }
    if (deps.roomPlanExecutor && !deps.roomPlanFactory) {
      throw new Error('roomPlanFactory is required when roomPlanExecutor is configured');
    }

    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => randomUUID());
    this.random = deps.random ?? Math.random;
    this.matchPlanRepository = deps.matchPlanRepository ?? {
      activateWithPlan: async (scrimId, _assignments, _maps, _policyVersion, startedAt) => {
        const current = await deps.scrimRepository.get(scrimId);
        if (!current || current.status !== 'checkin') return false;
        await deps.scrimRepository.setStatus(scrimId, 'active', startedAt);
        return true;
      },
      listSideAssignments: async () => [],
      listPlannedMaps: async () => [],
    };
    this.mapHistoryRepository = deps.mapHistoryRepository ?? {
      getPlayCounts: async () => [],
    };
  }

  private assertQueueConfigured(queueKey:string):void {
    if(this.deps.developmentQueue&&queueKey!==this.deps.developmentQueue.queueKey)throw Error('Only the configured development queue is available');
    if(!this.deps.developmentQueue&&(!Number.isSafeInteger(TM_SCRIM_RULES.queueSize)||TM_SCRIM_RULES.queueSize<2))throw Error('Scrim queues are not configured');
  }

  private async state(leagueId:LeagueId):Promise<ScrimOperationalState>{
    if(!this.deps.operationalState)return 'enabled';
    try{const state=await this.deps.operationalState(leagueId);return state==='enabled'||state==='paused'?state:'disabled';}catch{return 'disabled';}
  }

  async join(input: JoinQueueInput): Promise<QueueJoinResult> {
    this.assertQueueConfigured(input.queueKey);
    if(await this.state(input.leagueId)!=='enabled')throw Error('Scrim queue is paused or disabled.');
    await this.deps.admissionCheck?.(input.leagueId,input.queueKey,[input]);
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

    if(await this.state(input.leagueId)!=='enabled')throw Error('Scrim queue is paused or disabled.');
    await this.deps.queueRepository.enqueue(entry);
    if (!this.deps.queueRepository.lifecycleEventsAtomic) await this.deps.outbox.publish({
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

    let queueProgress: QueueJoinResult['queueProgress'] = null;
    const capacity = this.deps.developmentQueue?.queueSize??TM_SCRIM_RULES.queueSize;
    const formedScrim = await this.tryFormation(input.leagueId,input.queueKey,ids => {
      if(ids.includes(entry.id)) queueProgress={players:ids.length,capacity};
    });
    return {entry,formedScrim,queueProgress};
  }

  // Recovery is explicit: a queued owner can retry the existing FIFO without
  // a second entry, new timestamp, priority change or automatic requeue.
  async retryFormation(input: JoinQueueInput): Promise<ScrimSession | null> {
    this.assertQueueConfigured(input.queueKey);
    if(await this.state(input.leagueId)!=='enabled')throw Error('Scrim queue is paused or disabled.');
    await this.deps.admissionCheck?.(input.leagueId,input.queueKey,[input]);
    const active=await this.deps.queueRepository.listActive(input.leagueId,input.queueKey);
    if(!active.some(e=>e.playerId===input.playerId&&e.discordUserId===input.discordUserId)) throw new Error('You are not currently queued with this identity.');
    return this.tryFormation(input.leagueId,input.queueKey);
  }

  private async tryFormation(leagueId: LeagueId, queueKey: string, observeSelection?: (entryIds: readonly string[]) => void): Promise<ScrimSession | null> {
    if(await this.state(leagueId)!=='enabled')return null;
    const formedAt = this.now();
    const formedScrim = await this.deps.scrimRepository.formFromQueue(
      leagueId,
      queueKey,
      this.deps.developmentQueue?.queueSize??TM_SCRIM_RULES.queueSize,
      this.newId(),
      formedAt,
      observeSelection,
    );

    if (formedScrim && !this.deps.scrimRepository.lifecycleEventsAtomic) {
      await this.deps.outbox.publish({
        id: this.newId(),
        leagueId,
        topic: 'scrim.formed',
        aggregateId: formedScrim.id,
        payload: {
          queueKey,
          playerIds: formedScrim.participants.map((participant) => participant.playerId),
        },
        occurredAt: formedAt,
      });
    }

    return formedScrim;
  }

  async leave(leagueId: LeagueId, queueKey: string, playerId: PlayerId): Promise<boolean> {
    const active = await this.deps.queueRepository.listActive(leagueId, queueKey);
    const entry = active.find((queued) => queued.playerId === playerId);
    if (!entry) return false;

    const leftAt = this.now();
    if (!await this.deps.queueRepository.remove(entry.id, leftAt)) return false;
    if (!this.deps.queueRepository.lifecycleEventsAtomic) await this.deps.outbox.publish({
      id: this.newId(),
      leagueId,
      topic: 'queue.left',
      aggregateId: entry.id,
      payload: { queueKey, playerId },
      occurredAt: leftAt,
    });
    return true;
  }

  async checkInCurrent(leagueId: LeagueId, playerId: PlayerId, discordId?: string): Promise<ScrimSession> {
    const scrim = await this.deps.scrimRepository.findCurrentByPlayer(leagueId, playerId);
    if (!scrim) {
      throw new Error(`Player ${playerId} does not have a current scrim`);
    }
    return this.checkIn(scrim.id, playerId, discordId);
  }

  async checkIn(scrimId: string, playerId: PlayerId, discordId?: string): Promise<ScrimSession> {
    const scrim = await this.deps.scrimRepository.get(scrimId);
    if (!scrim) throw new Error(`Scrim ${scrimId} was not found`);
    this.assertQueueConfigured(scrim.queueKey);
    if(this.deps.developmentQueue&&scrim.participants.length!==4)throw Error('Development scrim requires four participants');
    if (scrim.status !== 'checkin') {
      throw new Error(`Scrim ${scrimId} is not accepting check-ins`);
    }
    const existingParticipant = scrim.participants.find((participant) => participant.playerId === playerId);
    if (!existingParticipant || (discordId !== undefined && existingParticipant.discordUserId !== discordId)) {
      throw new Error(`Player ${playerId} is not a participant in scrim ${scrimId}`);
    }
    await this.deps.admissionCheck?.(scrim.leagueId,scrim.queueKey,[existingParticipant]);
    if(await this.state(scrim.leagueId)==='disabled')throw Error('Scrim check-in is disabled.');
    const checkedInAt = this.now();
    // A previous all-ready attempt may have been deferred by an unavailable
    // admission service. Retrying check-in must be able to resume activation.
    if (!existingParticipant.checkedInAt && await this.deps.scrimRepository.checkIn(scrimId, playerId, checkedInAt)) {
      if (!this.deps.scrimRepository.lifecycleEventsAtomic) await this.deps.outbox.publish({
        id: this.newId(),
        leagueId: scrim.leagueId,
        topic: 'scrim.checked_in',
        aggregateId: scrimId,
        payload: { playerId },
        occurredAt: checkedInAt,
      });
    }
    const updated = await this.deps.scrimRepository.get(scrimId);
    if (!updated) throw new Error(`Scrim ${scrimId} disappeared after check-in`);
    if (updated.status !== 'checkin') return updated;

    if (updated.participants.every((participant) => participant.checkedInAt !== null)) {
      if(await this.state(updated.leagueId)==='disabled')return updated;
      const prepared=this.deps.prepareActivation
        ? await this.deps.prepareActivation(updated,()=>this.selectMaps(updated,checkedInAt))
        : {assignments:createSlotOrderAssignments(updated),maps:await this.selectMaps(updated,checkedInAt),policyVersion:SLOT_ORDER_POLICY_VERSION};
      if(!prepared)return (await this.deps.scrimRepository.get(scrimId))??updated;
      const {assignments,maps:plannedMaps,policyVersion}=prepared;
      // Recheck the entire field immediately before activation, including
      // participants who checked in earlier. Do not disclose another player's reason.
      await this.deps.admissionCheck?.(updated.leagueId,updated.queueKey,updated.participants);
      if(await this.state(updated.leagueId)==='disabled')return updated;
      const activatedAt=this.now();
      const activated = await this.matchPlanRepository.activateWithPlan(
        scrimId,
        assignments,
        plannedMaps,
        policyVersion,
        activatedAt,
      );

      if (activated) {
        const activeSession: ScrimSession = { ...updated, status: 'active', startedAt: activatedAt };
        const roomPlan = this.deps.roomPlanFactory?.(activeSession, plannedMaps);

        if (roomPlan) {
          const persisted = await this.deps.roomPlanRepository!.savePlanned(
            roomPlan,
            scrimId,
            activatedAt,
          );
          if (!persisted) {
            throw new Error(`Room plan ${roomPlan.planId} already exists`);
          }

          await this.deps.outbox.publish({
            id: this.newId(),
            leagueId: updated.leagueId,
            topic: 'scrim.room_planned',
            aggregateId: scrimId,
            payload: plannedRoomEvent(roomPlan),
            occurredAt: activatedAt,
          });

          if (this.deps.roomPlanExecutor) {
            try {
              const provisioned = await this.deps.roomPlanExecutor(roomPlan.planId);
              if (provisioned) {
                await this.deps.outbox.publish({
                  id: this.newId(),
                  leagueId: updated.leagueId,
                  topic: 'scrim.room_ready',
                  aggregateId: scrimId,
                  payload: readyRoomEvent(roomPlan.planId,provisioned),
                  occurredAt: this.now(),
                });
              }
            } catch {
              await this.deps.outbox.publish({
                id: this.newId(),
                leagueId: updated.leagueId,
                topic: 'scrim.room_failed',
                aggregateId: scrimId,
                payload: failedRoomEvent(roomPlan.planId),
                occurredAt: this.now(),
              });
            }
          }
        }

        if (!this.matchPlanRepository.lifecycleEventsAtomic) await this.deps.outbox.publish({
          id: this.newId(),
          leagueId: updated.leagueId,
          topic: 'scrim.started',
          aggregateId: scrimId,
          payload: {
            playerIds: updated.participants.map((participant) => participant.playerId),
            sideAssignments: assignments,
            sideAssignmentPolicy: policyVersion,
            maps: plannedMaps,
            roomPlanId: roomPlan?.planId ?? null,
          },
          occurredAt: activatedAt,
        });
        return activeSession;
      }

      const current = await this.deps.scrimRepository.get(scrimId);
      return current ?? updated;
    }

    return updated;
  }

  private async selectMaps(session: ScrimSession, selectedAt: Date): Promise<PlannedScrimMap[]> {
    if(this.deps.developmentQueue){
      this.assertQueueConfigured(session.queueKey);
      return this.deps.developmentQueue.maps.map(m=>({...m}));
    }
    const queueVariants = TM_SCRIM_MAPS.queueVariants as Record<string, string>;
    const variantKey = queueVariants[session.queueKey];
    if (!variantKey) throw new Error(`No map variant configured for queue ${session.queueKey}`);

    const activeMaps: ScrimMapCandidate[] = TM_SCRIM_MAPS.maps
      .filter((map) => map.active)
      .map((map) => {
        const variants = map.variants as Record<string, { uid: string; name: string }>;
        const variant = variants[variantKey];
        if (!variant) throw new Error(`Map ${map.key} has no ${variantKey} variant`);
        return { key: map.key, uid: variant.uid, name: variant.name };
      });

    const historySince = new Date(
      selectedAt.getTime() - TM_SCRIM_MAPS.policy.historyDays * 24 * 60 * 60 * 1000,
    );
    const playerIds = session.participants.map((participant) => participant.playerId);
    const history = await this.mapHistoryRepository.getPlayCounts(
      session.leagueId,
      playerIds,
      activeMaps.map((map) => map.key),
      historySince,
    );

    return selectScrimMaps(
      activeMaps,
      history,
      TM_SCRIM_RULES.mapsPerScrim,
      TM_SCRIM_MAPS.policy,
      this.random,
    ).map((map, index) => ({ ...map, order: index + 1 }));
  }

  async cancelExpiredCheckins(leagueId: LeagueId, timeoutMs: number): Promise<ScrimSession[]> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Check-in timeout must be a positive duration');
    }

    if(await this.state(leagueId)==='disabled')return [];
    const cancelledAt = this.now();
    const cutoff = new Date(cancelledAt.getTime() - timeoutMs);
    const expired = await this.deps.scrimRepository.listCheckinBefore(leagueId, cutoff);
    const cancelled: ScrimSession[] = [];

    for (const scrim of expired) {
      if(await this.state(leagueId)==='disabled')break;
      const wonCancellation = await this.deps.scrimRepository.cancelCheckin(scrim.id, cancelledAt, true);
      if (!wonCancellation) continue;

      // Cancellation holds the session row; re-read the final field instead of
      // reporting the stale pre-sweep snapshot.
      const final = await this.deps.scrimRepository.get(scrim.id);
      if (!final || final.status !== 'cancelled') throw new Error('Cancelled scrim state unavailable.');
      const checkedInPlayerIds = final.participants
        .filter((participant) => participant.checkedInAt !== null)
        .map((participant) => participant.playerId);
      const missingPlayerIds = final.participants
        .filter((participant) => participant.checkedInAt === null)
        .map((participant) => participant.playerId);

      if (!this.deps.scrimRepository.lifecycleEventsAtomic) await this.deps.outbox.publish({
        id: this.newId(),
        leagueId,
        topic: 'scrim.checkin_expired',
        aggregateId: scrim.id,
        payload: { checkedInPlayerIds, missingPlayerIds },
        occurredAt: cancelledAt,
      });

      cancelled.push(final);
    }

    return cancelled;
  }
}
