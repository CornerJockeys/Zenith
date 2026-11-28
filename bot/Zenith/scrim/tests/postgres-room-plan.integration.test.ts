import { readFile } from 'node:fs/promises';
import {RoomInterruptionReview} from "../src/integrations/room-interruption-review.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProvisionedRoom, RoomProvisioningPlan } from '@tm-league/room-provisioning';
import { PostgresRoomPlanRepository } from '../src/persistence/postgres-room-plan-repository.js';
import { createPool } from '../src/persistence/pool.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb('Postgres room plan repository', () => {
  const pool = createPool(databaseUrl!);
  const repository = new PostgresRoomPlanRepository(pool);

  const plan: RoomProvisioningPlan = {
    planId: 'MLE:scrim:scrim-1',
    leagueId: 'MLE',
    purpose: 'scrim',
    clubId: 51617,
    roomName: 'SCRIM TEST',
    maps: [
      { key: 'BATTERY', uid: 'uid-battery' },
      { key: 'NIRVANA', uid: 'uid-nirvana' },
      { key: 'SKRRRT', uid: 'uid-skrrrt' },
    ],
    settings: {},
    region: 'ca-central',
    maxPlayers: 16,
    script: 'TrackMania/TM_Rounds_Online.Script.txt',
    scalable: false,
    password: true,
  };

  const provisionedRoom: ProvisionedRoom = {
    provider: 'nadeo-club',
    clubId: 51617,
    apiRoomId: '1163159',
    internalRoomId: '466491',
    name: 'SCRIM TEST',
    joinLink: 'join-link',
    source: 'automatic',
  };

  beforeAll(async () => {
    await pool.query('SELECT 1');
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE room_provisioning_plans, room_execution_journal, room_assignment_delivery, room_interruption_reviews, room_teardown_attempts, room_teardown_observations');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('stores and reads the immutable planned snapshot', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');

    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(true);
    await expect(repository.get(plan.planId)).resolves.toEqual({
      plan,
      aggregateId: 'scrim-1',
      status: 'planned',
      createdAt,
    });
  });

  it('uses planId as an idempotency key and refuses duplicate insertion', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');

    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(true);
    expect(await repository.savePlanned(plan, 'scrim-1', createdAt)).toBe(false);

    const count = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM room_provisioning_plans WHERE plan_id = $1',
      [plan.planId],
    );
    expect(count.rows[0]?.count).toBe('1');
  });

  it('allows only one worker to claim a planned room for provisioning', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');
    const claimedAt = new Date('2026-09-05T20:31:00Z');
    await repository.savePlanned(plan, 'scrim-1', createdAt);

    const [first, second] = await Promise.all([
      repository.claimProvisioning(plan.planId, claimedAt),
      repository.claimProvisioning(plan.planId, claimedAt),
    ]);

    const winners = [first, second].filter((candidate) => candidate !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({
      plan,
      aggregateId: 'scrim-1',
      status: 'provisioning',
    });
    expect((await repository.get(plan.planId))?.status).toBe('provisioning');
  });

  it('persists create identity and journals uncertain recovery atomically',async()=>{
    const at=new Date('2026-09-05T20:30:00Z');await repository.savePlanned(plan,'scrim-1',at);await repository.claimProvisioning(plan.planId,at);
    expect(await repository.markCreated(plan.planId,provisionedRoom,at)).toBe(true);
    expect(await repository.markUncertain(plan.planId,at)).toBe(true);
    expect(await repository.claimProvisioning(plan.planId,at)).toBeNull();
    const recovery=await Promise.all([repository.claimRecovery(plan.planId,at),repository.claimRecovery(plan.planId,at)]);expect(recovery.filter(Boolean)).toHaveLength(1);
    expect(recovery.find(Boolean)?.providerApiRoomId).toBe(provisionedRoom.apiRoomId);
    expect(await repository.markReady(plan.planId,provisionedRoom,at)).toBe(true);
    const j=await pool.query('SELECT state,provider_api_room_id FROM room_execution_journal WHERE plan_id=$1 ORDER BY journal_id',[plan.planId]);
    expect(j.rows.map(x=>x.state)).toEqual(['planned','provisioning','provisioning','uncertain','provisioning','ready']);
    expect(j.rows[2].provider_api_room_id).toBe(provisionedRoom.apiRoomId);
    await expect(pool.query("UPDATE room_execution_journal SET state='planned'")).rejects.toThrow('room_execution_journal_immutable');
  });

  it('records provider identifiers only after a successful provisioning claim', async () => {
    const createdAt = new Date('2026-09-05T20:30:00Z');
    const claimedAt = new Date('2026-09-05T20:31:00Z');
    const readyAt = new Date('2026-09-05T20:32:00Z');
    await repository.savePlanned(plan, 'scrim-1', createdAt);

    expect(await repository.markReady(plan.planId, provisionedRoom, readyAt)).toBe(false);
    expect(await repository.claimProvisioning(plan.planId, claimedAt)).not.toBeNull();
    expect(await repository.markReady(plan.planId, provisionedRoom, readyAt)).toBe(true);
    expect(await repository.markReady(plan.planId, provisionedRoom, readyAt)).toBe(false);

    await expect(repository.get(plan.planId)).resolves.toMatchObject({
      plan,
      aggregateId: 'scrim-1',
      status: 'ready',
      provider: 'nadeo-club',
      providerApiRoomId: '1163159',
      providerInternalRoomId: '466491',
      joinLink: 'join-link',
      createdAt,
    });
  });
 it('requires explicit stopped-worker review, pins the journal and never enables unknown-ID create',async()=>{
  const at=new Date();await repository.savePlanned(plan,'scrim-1',at);await repository.claimProvisioning(plan.planId,at);
  const review=new RoomInterruptionReview(pool),view=await review.inspect(plan.leagueId,plan.planId);
  const input={leagueId:plan.leagueId,planId:plan.planId,requestId:'interruption-1',expectedJournalId:view!.journal_id,operatorId:'ops-test',reason:'Stopped worker after crash',confirm:true as const,workersQuiesced:true as const};
  await expect(review.markInterrupted({...input,workersQuiesced:false as never})).rejects.toThrow('invalid_room_interruption_review');
  await expect(review.markInterrupted({...input,expectedJournalId:'1'})).rejects.toThrow();
  const a=await review.markInterrupted(input);expect(a).toMatchObject({disposition:'uncertain',recoveryPossible:false,createAllowed:false});
  expect(await review.markInterrupted(input)).toEqual(a);
  await expect(review.markInterrupted({...input,reason:'changed'})).rejects.toThrow('room_interruption_request_conflict');
  expect(await repository.claimRecovery(plan.planId,at)).toBeNull();expect(await repository.claimProvisioning(plan.planId,at)).toBeNull();
 });
 it('preserves exact checkpoint identity during interrupted-worker review',async()=>{
  const at=new Date();await repository.savePlanned(plan,'scrim-1',at);await repository.claimProvisioning(plan.planId,at);
  const review=new RoomInterruptionReview(pool),before=await review.inspect(plan.leagueId,plan.planId);
  await repository.markCreated(plan.planId,provisionedRoom,at);
  const input={leagueId:plan.leagueId,planId:plan.planId,requestId:'interruption-2',expectedJournalId:before!.journal_id,operatorId:'ops-test',reason:'Stopped worker after checkpoint',confirm:true as const,workersQuiesced:true as const};
  await expect(review.markInterrupted(input)).rejects.toThrow('room_interruption_context_changed');
  const after=await review.inspect(plan.leagueId,plan.planId);
  const a=await review.markInterrupted({...input,expectedJournalId:after!.journal_id});expect(a).toMatchObject({activityId:provisionedRoom.apiRoomId,recoveryPossible:true,createAllowed:false});
  expect((await repository.claimRecovery(plan.planId,at))?.providerApiRoomId).toBe(provisionedRoom.apiRoomId);
 });

 it('blocks interruption review while a provider worker holds the execution lock',async()=>{
  const at=new Date();await repository.savePlanned(plan,'scrim-1',at);await repository.claimProvisioning(plan.planId,at);
  const review=new RoomInterruptionReview(pool),view=await review.inspect(plan.leagueId,plan.planId);
  const input={leagueId:plan.leagueId,planId:plan.planId,requestId:'lock-review',expectedJournalId:view!.journal_id,operatorId:'ops-test',reason:'Stopped workers',confirm:true as const,workersQuiesced:true as const};
  await repository.withExecutionLock(plan.planId,async()=>{
   await expect(review.markInterrupted(input)).rejects.toThrow('room_execution_busy');
   await expect(repository.withExecutionLock(plan.planId,async()=>null)).rejects.toThrow('room_execution_busy');
  });
  expect((await review.markInterrupted(input)).disposition).toBe('uncertain');
 });


  it('audits historical room outbox shapes without returning evidence values', async () => {
    const client = await pool.connect();
    try {
      // A session-local table shadows the actual outbox. No real records are read or altered.
      await client.query('CREATE TEMP TABLE event_outbox (topic text NOT NULL, payload jsonb NOT NULL, published_at timestamptz)');
      const sql = await readFile(new URL('../scripts/audit-room-outbox.sql', import.meta.url), 'utf8');
      const runAudit = async () => {
        const results = await client.query(sql) as unknown as { command: string; rows: Record<string, unknown>[] }[];
        return results.find(result => result.command === 'SELECT')!.rows;
      };
      const row = (kind: string, total: number, flagged: number, published: number, unpublished: number) => ({
        kind, total: String(total), requires_review: String(flagged),
        published_requires_review: String(published), unpublished_requires_review: String(unpublished),
      });
      expect(await runAudit()).toEqual([
        row('failed',0,0,0,0), row('other_room_topic',0,0,0,0), row('planned',0,0,0,0), row('ready',0,0,0,0),
      ]);
      const planned = {planId:'plan',purpose:'scrim',clubId:1,roomName:'test',maps:[{key:'map',uid:'uid'}]};
      const ready = {roomPlanId:'plan',provider:'nadeo-club',apiRoomId:'1',internalRoomId:null,joinAuthorized:false};
      const failed = {roomPlanId:'plan',message:'Room provisioning requires review',joinAuthorized:false};
      const fixtures: [string, unknown, boolean][] = [
        ['scrim.room_planned',planned,true],
        ['scrim.room_planned',{...planned,settings:{password:'fixture-only-secret'}},true],
        ['scrim.room_planned',{...planned,maps:[{key:'map',uid:'uid',joinLink:'fixture-only-secret'}]},false],
        ['scrim.room_planned',{...planned,maps:{key:'map'}},false],
        ['scrim.room_planned',{...planned,maps:[null]},false],
        ['scrim.room_ready',ready,false],
        ['scrim.room_ready',{...ready,joinLink:'fixture-only-secret'},true],
        ['scrim.room_ready',{...ready,joinAuthorized:true},false],
        ['scrim.room_ready',[],false],
        ['scrim.room_failed',failed,true],
        ['scrim.room_failed',{...failed,message:'fixture-only-secret'},true],
        ['scrim.room_failed',{roomPlanId:'plan',joinAuthorized:false},false],
        ['scrim.room_future',{},false],
        ['scrim.roomXnot_a_room',{},false],
        ['other.topic',{},true],
      ];
      for (const [topic,payload,published] of fixtures) {
        await client.query('INSERT INTO event_outbox(topic,payload,published_at) VALUES ($1,$2::jsonb,$3)',
          [topic,JSON.stringify(payload),published ? new Date() : null]);
      }
      const report = await runAudit();
      expect(report).toEqual([
        row('failed',3,2,1,1), row('other_room_topic',1,1,0,1), row('planned',5,4,1,3), row('ready',4,3,1,2),
      ]);
      expect(JSON.stringify(report)).not.toContain('fixture-only-secret');
      expect((await client.query('SELECT count(*) AS count FROM event_outbox')).rows[0].count).toBe(String(fixtures.length));
    } finally {
      try { await client.query('ROLLBACK'); } finally { client.release(true); }
    }
  });
});
