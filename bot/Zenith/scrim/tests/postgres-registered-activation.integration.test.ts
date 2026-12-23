import {completeDevelopmentScrim} from '../src/persistence/complete-development-scrim.js';
import {RoomTeardown} from "../src/integrations/room-teardown.js";
import {RoomAssignmentSync} from "../src/integrations/room-assignment-sync.js";
import {PostgresRoomPlanRepository} from "../src/persistence/postgres-room-plan-repository.js";
import {afterAll,afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RecordingIntakeSync} from '../src/integrations/recording-intake-sync.js';
import {PostgresScrimActivation} from '../src/integrations/postgres-scrim-activation.js';
import {readPlayerSessionStatus} from '../src/persistence/player-session-status.js';
import {formatPlayerSessionStatus} from '../src/discord/player-session-status.js';
import {PostgresQueueRepository,PostgresScrimRepository} from '../src/persistence/postgres-repositories.js';
import {PostgresMatchPlanRepository} from '../src/persistence/postgres-match-plan-repository.js';
import {createPool} from '../src/persistence/pool.js';
import type {ScrimSession} from '../src/core/types.js';
const url=process.env.DATABASE_URL?.trim();
const describeDb=url?describe:describe.skip;
describeDb('registered scrim activation',()=>{
 const pool=createPool(url!);
 const sessions=new PostgresScrimRepository(pool),plans=new PostgresMatchPlanRepository(pool,true,true);
 const make=():ScrimSession=>({id:'plan-test',leagueId:'test',queueKey:'test',status:'checkin',participants:[1,2,3,4].map(slot=>({playerId:'TM'+slot,discordUserId:'123450'+slot,slot,checkedInAt:null})),createdAt:new Date(),startedAt:null,completedAt:null});
 const maps=[{order:1,key:'school',uid:'school',name:'School'}];
 beforeEach(async()=>{await pool.query('TRUNCATE scrim_sessions CASCADE');await pool.query('TRUNCATE room_provisioning_plans,room_execution_journal,room_assignment_delivery,room_interruption_reviews, room_teardown_attempts, room_teardown_observations');});
 afterAll(async()=>{await pool.end();});
 afterEach(()=>vi.unstubAllGlobals());
 async function ready(ffa=false){const s=make();if(ffa)s.queueKey='development';await sessions.create(s);for(const p of s.participants)await sessions.checkIn(s.id,p.playerId,new Date());return (await sessions.get(s.id))!;}
 it('freezes a four-slot development plan, retries identical registration and activates atomically',async()=>{
  const s=await ready(true),select=vi.fn(async()=>maps);
  const registerPlan=vi.fn(async (_id:string,_body:object)=>'b'.repeat(64)).mockRejectedValueOnce(Error('lost acknowledgment'));
  const readConfig=vi.fn(async()=>({revision:4,maps:await select()}));
  const activation=new PostgresScrimActivation(pool,{registerPlan,cancelPlan:vi.fn(async()=>{})},'test','sandbox-weekend',true,readConfig);
  await expect(activation.prepare(s,select)).rejects.toThrow('lost acknowledgment');
  const legacy=new PostgresScrimActivation(pool,{registerPlan,cancelPlan:vi.fn(async()=>{})},'test','sandbox-weekend');
  await expect(legacy.prepare(s,select)).rejects.toThrow('reservation context changed');
  const prepared=(await activation.prepare(s,select))!;
  expect(prepared.policyVersion).toBe('ffa-slot-order-v1');
  expect(prepared.assignments.map(a=>a.side)).toEqual(['A','B','C','D']);
  expect(select).toHaveBeenCalledTimes(1);
  expect(registerPlan.mock.calls[0]).toEqual(registerPlan.mock.calls[1]);
  expect(registerPlan.mock.calls[1]?.[1]).toMatchObject({seasonId:'sandbox-weekend',queueKey:'development',policy:'development',plan:{configRevision:4,sidePolicyVersion:'ffa-slot-order-v1',participants:[{tmidNumber:1,side:'A'},{tmidNumber:2,side:'B'},{tmidNumber:3,side:'C'},{tmidNumber:4,side:'D'}]}});
  await expect(new PostgresMatchPlanRepository(pool).activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date())).rejects.toThrow('confirmed four-player plan');
  expect(await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date())).toBe(true);
  expect(await plans.listSideAssignments(s.id)).toEqual(prepared.assignments);
  expect(await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date())).toBe(false);
 });
 it('completes only a confirmed development scrim, preserving the close worker and no-credit boundary',async()=>{
  const s=await ready();
  const activation=new PostgresScrimActivation(pool,{registerPlan:vi.fn(async()=> 'a'.repeat(64)),cancelPlan:vi.fn(async()=>{})},'test','season');
  const prepared=(await activation.prepare(s,async()=>maps))!;
  await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date());
  const args={leagueId:'test',scrimId:s.id,confirm:false};
  expect(await completeDevelopmentScrim(pool,args)).toMatchObject({status:'active',changed:false,activationConfirmed:false});
  await expect(completeDevelopmentScrim(pool,{...args,confirm:true})).rejects.toThrow('activation not confirmed');
  await expect(completeDevelopmentScrim(pool,{...args,leagueId:'other',confirm:true})).rejects.toThrow();
  const send=vi.fn(async (url:URL,init:RequestInit)=>{
    const input=JSON.parse(String(init.body));
    if(url.pathname.endsWith('/activate'))return new Response(JSON.stringify({scrimId:s.id,status:'activated',...input}));
    if(url.pathname.endsWith('/close'))return new Response(JSON.stringify({scrimId:s.id,status:'closed',roomFence:input.roomFence}));
    return new Response(null,{status:500});
  });
  vi.stubGlobal('fetch',send);
  const worker=new RecordingIntakeSync(pool,{apiBaseUrl:'https://example.test',token:'x'.repeat(32),seasonId:'season',leagueId:'test'});
  await worker.sweep();
  const before=await pool.query("SELECT count(*)::int AS n FROM event_outbox WHERE league_id='test' AND aggregate_id=$1 AND topic='scrim.submitted'",[s.id]);
  const results=await Promise.all([completeDevelopmentScrim(pool,{...args,confirm:true}),completeDevelopmentScrim(pool,{...args,confirm:true})]);
  expect(results.filter(r=>r.changed)).toHaveLength(1);
  expect(results.every(r=>r.status==='submitted'&&!r.competitiveCreditConfirmed&&!r.backendClosed)).toBe(true);
  const after=await pool.query("SELECT count(*)::int AS n FROM event_outbox WHERE league_id='test' AND aggregate_id=$1 AND topic='scrim.submitted'",[s.id]);
  expect(after.rows[0].n-before.rows[0].n).toBe(1);
  await worker.sweep();await worker.sweep();
  expect(send.mock.calls.filter(([url])=>url.pathname.endsWith('/close'))).toHaveLength(1);
  expect(await completeDevelopmentScrim(pool,{...args,confirm:true})).toMatchObject({status:'submitted',changed:false,backendClosed:true,competitiveCreditConfirmed:false});
 });
 it('reads only the linked player queue/session snapshot and never confirms activation from readiness',async()=>{
  const s=await ready();
  await pool.query('DELETE FROM queue_entries WHERE id=$1',['status-test-queue']);
  try {
   await pool.query('INSERT INTO queue_entries (id,league_id,queue_key,player_id,discord_user_id,joined_at) VALUES ($1,$2,$3,$4,$5,$6)',['status-test-queue','test','casual','TM1','1234501',new Date()]);
   const snapshot=await readPlayerSessionStatus(pool,'test','TM1','1234501');
   expect(snapshot.queues).toHaveLength(1);
   expect(snapshot.sessions).toEqual([{id:s.id,queueKey:'test',status:'checkin',checkedIn:true,readyCount:4,participantCount:4}]);
   const display=formatPlayerSessionStatus(snapshot,false);
   expect(display).toContain('activation not yet confirmed');
   expect(display).toContain('Queue actions are currently disabled');
   expect(display).not.toContain('1234502');
   for(const [league,player,discord] of [['other','TM1','1234501'],['test','TM1','wrong'],['test','TM2','1234501']]){
    expect(await readPlayerSessionStatus(pool,league!,player!,discord!)).toEqual({queues:[],sessions:[],truncated:false});
   }
   await sessions.cancelCheckin(s.id,new Date());
   expect((await readPlayerSessionStatus(pool,'test','TM1','1234501')).sessions).toEqual([]);
  } finally {await pool.query('DELETE FROM queue_entries WHERE id=$1',['status-test-queue']);}
 });
 it('observes only the bounded FIFO field inside the PostgreSQL formation transaction',async()=>{
  const queues=new PostgresQueueRepository(pool),league='queue-count-test';
  await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);
  try{
   const now=new Date();const selected:string[][]=[];
   for(let i=1;i<=5;i++){
    await queues.enqueue({id:'count-entry-'+i,leagueId:league,queueKey:'development',playerId:'TM'+i,discordUserId:'d'+i,joinedAt:new Date(now.getTime()+i)});
    if(i<4){expect(await sessions.formFromQueue(league,'development',4,'count-scrim',now,ids=>selected.push([...ids]))).toBeNull();expect(selected.at(-1)).toHaveLength(i);}
   }
   const formed=await sessions.formFromQueue(league,'development',4,'count-scrim',now,ids=>selected.push([...ids]));
   expect(selected.at(-1)).toEqual(['count-entry-1','count-entry-2','count-entry-3','count-entry-4']);
   expect(formed?.participants.map(p=>p.playerId)).toEqual(['TM1','TM2','TM3','TM4']);
   expect((await queues.listActive(league,'development')).map(e=>e.playerId)).toEqual(['TM5']);
  }finally{await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);}
 });
 it('serializes queue formation across queues and keeps the first check-in immutable',async()=>{
  const queues=new PostgresQueueRepository(pool),league='id1-race';
  await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);
  try {
   const at=new Date();
   const entry=(id:string,queueKey:string,playerId:string)=>({id,leagueId:league,queueKey,playerId,discordUserId:'d-'+playerId,joinedAt:at});
   const results=await Promise.allSettled([queues.enqueue(entry('race-a1','a','TM1')),queues.enqueue(entry('race-a1-copy','a','TM1'))]);
   expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
   await queues.enqueue(entry('race-a2','a','TM2'));
   await queues.enqueue(entry('race-b1','b','TM1'));
   await queues.enqueue(entry('race-b2','b','TM3'));
   const formed=await Promise.all([sessions.formFromQueue(league,'a',2,'race-session-a',at),sessions.formFromQueue(league,'b',2,'race-session-b',at)]);
   const live=formed.filter(Boolean);
   expect(live).toHaveLength(1);
   const s=live[0]!;
   const later=new Date(at.getTime()+1000);
   const checks=await Promise.all([sessions.checkIn(s.id,'TM1',at),sessions.checkIn(s.id,'TM1',later)]);
   expect(checks.filter(Boolean)).toHaveLength(1);
   const first=(await sessions.get(s.id))!.participants.find(p=>p.playerId==='TM1')!.checkedInAt;
   expect(await sessions.checkIn(s.id,'TM1',new Date(at.getTime()+2000))).toBe(false);
   expect((await sessions.get(s.id))!.participants.find(p=>p.playerId==='TM1')!.checkedInAt).toEqual(first);
   expect(await sessions.cancelCheckin(s.id,later)).toBe(true);
   const other=s.participants.find(p=>p.playerId!=='TM1')!;
   expect(await sessions.checkIn(s.id,other.playerId,later)).toBe(false);
   expect((await sessions.get(s.id))!.participants.find(p=>p.playerId===other.playerId)!.checkedInAt).toBeNull();
   const blockedQueue=s.queueKey==='a'?'b':'a';
   const remaining=await queues.listActive(league,blockedQueue);
   expect(remaining).toHaveLength(2);
   const remove=await Promise.all([queues.remove(remaining[0]!.id,later),queues.remove(remaining[0]!.id,later)]);
   expect(remove.filter(Boolean)).toHaveLength(1);
  } finally {await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);}
 });
 it('commits lifecycle events with state and rolls back if outbox write fails',async()=>{
  const queues=new PostgresQueueRepository(pool),league='id1-atomic';
  await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);
  await pool.query('DELETE FROM event_outbox WHERE league_id=$1',[league]);
  try {
   const at=new Date();
   const e={id:'atomic-q1',leagueId:league,queueKey:'a',playerId:'TM1',discordUserId:'d1',joinedAt:at};
   await pool.query("ALTER TABLE event_outbox ADD CONSTRAINT id1_test_outbox_failure CHECK (league_id <> 'id1-atomic') NOT VALID");
   try{
    await expect(queues.enqueue(e)).rejects.toThrow();
    expect(await queues.listActive(league,'a')).toEqual([]);
   }finally{await pool.query('ALTER TABLE event_outbox DROP CONSTRAINT id1_test_outbox_failure');}
   await queues.enqueue(e);
   await queues.enqueue({...e,id:'atomic-q2',playerId:'TM2',discordUserId:'d2'});
   const s=(await sessions.formFromQueue(league,'a',2,'atomic-session',at))!;
   await pool.query("ALTER TABLE event_outbox ADD CONSTRAINT id1_test_outbox_failure CHECK (league_id <> 'id1-atomic') NOT VALID");
   try{
    await expect(sessions.checkIn(s.id,'TM1',at)).rejects.toThrow();
    expect((await sessions.get(s.id))!.participants[0]!.checkedInAt).toBeNull();
   }finally{await pool.query('ALTER TABLE event_outbox DROP CONSTRAINT id1_test_outbox_failure');}
   expect(await sessions.checkIn(s.id,'TM1',at)).toBe(true);
   expect(await sessions.checkIn(s.id,'TM1',at)).toBe(false);
   expect(await sessions.cancelCheckin(s.id,at,true)).toBe(true);
   expect(await sessions.cancelCheckin(s.id,at,true)).toBe(false);
   const events=await pool.query('SELECT topic,payload FROM event_outbox WHERE league_id=$1',[league]);
   expect(events.rows.map(r=>r.topic).sort()).toEqual(['queue.joined','queue.joined','scrim.formed','scrim.checked_in','scrim.checkin_expired'].sort());
   expect(events.rows.find(r=>r.topic==='scrim.checkin_expired')!.payload).toEqual({checkedInPlayerIds:['TM1'],missingPlayerIds:['TM2']});
  } finally{
   await pool.query('DELETE FROM queue_entries WHERE league_id=$1',[league]);
   await pool.query('DELETE FROM event_outbox WHERE league_id=$1',[league]);
  }
 });
 it('persists exact selection across lost acknowledgment and requires matching registration for activation',async()=>{
  const s=await ready(),select=vi.fn(async()=>maps);
  const registerPlan=vi.fn(async (_id:string,_body:object)=>'a'.repeat(64)).mockRejectedValueOnce(Error('lost acknowledgment'));
  const activation=new PostgresScrimActivation(pool,{registerPlan,cancelPlan:vi.fn(async()=>{})},'test','season');
  await expect(activation.prepare(s,select)).rejects.toThrow('lost acknowledgment');
  expect((await sessions.get(s.id))?.status).toBe('checkin');
  const prepared=(await activation.prepare(s,select))!;
  expect(select).toHaveBeenCalledTimes(1);expect(registerPlan.mock.calls[0]).toEqual(registerPlan.mock.calls[1]);
  await expect(plans.activateWithPlan(s.id,prepared.assignments,[{...maps[0]!,uid:'wrong'}],prepared.policyVersion,new Date())).rejects.toThrow('not confirmed');
  expect(await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date())).toBe(true);
  expect(await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date())).toBe(false);
  const started=await pool.query("SELECT payload FROM event_outbox WHERE topic='scrim.started' AND aggregate_id=$1 AND league_id='test'",[s.id]);
  expect(started.rows.at(-1)?.payload).toMatchObject({playerIds:['TM1','TM2','TM3','TM4'],roomPlanId:null});
  const sync=await pool.query('SELECT registered_at,season_id,policy FROM scrim_recording_sync WHERE scrim_id=$1',[s.id]);expect(sync.rows[0]).toMatchObject({season_id:'season',policy:'development'});expect(sync.rows[0].registered_at).toBeTruthy();
  const record=await pool.query('SELECT * FROM scrim_activation_delivery WHERE scrim_id=$1',[s.id]);
  expect(record.rows[0]).toMatchObject({plan_sha256:'a'.repeat(64),confirmed_at:null});
  const send=vi.fn(async (url:URL,init:RequestInit)=>{
    const input=JSON.parse(String(init.body));
    if(url.pathname.endsWith('/activate'))return new Response(JSON.stringify({scrimId:s.id,status:'activated',...input}));
    if(url.pathname.endsWith('/close'))return new Response(JSON.stringify({scrimId:s.id,status:'closed',roomFence:input.roomFence}));
    return new Response(null,{status:500});
  });
  vi.stubGlobal('fetch',send);
  const worker=new RecordingIntakeSync(pool,{apiBaseUrl:'https://example.test',token:'x'.repeat(32),seasonId:'season',leagueId:'test'});
  await worker.sweep();await worker.sweep();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0].pathname).toBe('/v1/internal/scrim-intake/'+s.id+'/activate');
  expect((await pool.query('SELECT confirmed_at FROM scrim_activation_delivery WHERE scrim_id=$1',[s.id])).rows[0].confirmed_at).toBeTruthy();
  await sessions.setStatus(s.id,'submitted',new Date());
  await worker.sweep();
  expect(send).toHaveBeenCalledTimes(2);expect(send.mock.calls[1]?.[0].pathname).toBe('/v1/internal/scrim-intake/'+s.id+'/close');
 });
 it('cancellation wins over ambiguous registration and is reconciled once',async()=>{
  const s=await ready(),registerPlan=vi.fn(async()=>{throw Error('lost acknowledgment');}),cancelPlan=vi.fn(async()=>{});
  const activation=new PostgresScrimActivation(pool,{registerPlan,cancelPlan},'test','season');
  await expect(activation.prepare(s,async()=>maps)).rejects.toThrow('lost acknowledgment');
  expect(await sessions.cancelCheckin(s.id,new Date())).toBe(true);
  await activation.sweepCancelled();await activation.sweepCancelled();
  expect(cancelPlan).toHaveBeenCalledTimes(1);
  expect(await activation.prepare(s,async()=>maps)).toBeNull();
  expect((await sessions.get(s.id))?.status).toBe('cancelled');
 });
 it('delivers ordered room reports from durable journal and retries identical lost acknowledgments',async()=>{
  const s=await ready(),activation=new PostgresScrimActivation(pool,{registerPlan:vi.fn(async()=> 'a'.repeat(64)),cancelPlan:vi.fn(async()=>{})},'test','season');
  const prepared=(await activation.prepare(s,async()=>maps))!;
  await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date());
  const repo=new PostgresRoomPlanRepository(pool),at=new Date();
  const plan={planId:'room-sync-test',leagueId:'test',purpose:'scrim' as const,clubId:144574,roomName:'TEST ROOM',maps:[{key:'school',uid:'school'}],settings:{},region:'ca-central',maxPlayers:16,script:'test',scalable:false,password:true};
  const room={provider:'nadeo-club',clubId:144574,apiRoomId:'11',internalRoomId:'22',name:'TEST ROOM',source:'automatic' as const,joinLink:'private-join',password:'private-password'};
  await repo.savePlanned(plan,s.id,at);await repo.claimProvisioning(plan.planId,at);await repo.markCreated(plan.planId,room,at);await repo.markUncertain(plan.planId,at);
  await repo.claimRecovery(plan.planId,at);await repo.markReady(plan.planId,room,at);
  const calls:Record<string,unknown>[]=[];let lose=true;
  const send=vi.fn(async (url:URL,init:RequestInit)=>{
   expect(url.pathname).toBe('/v1/internal/scrim-intake/'+s.id+'/room-sync');
   const input=JSON.parse(String(init.body));calls.push(input);
   expect(JSON.stringify(input)).not.toContain('private-');
   if(lose){lose=false;throw Error('lost acknowledgment');}
   return new Response(JSON.stringify({...input,leagueId:'test',sessionId:s.id,seasonId:'season',revision:input.expectedRevision+1,source:'coordinator_reported',actorTmidNumber:null,authority:'reported_only',joinAuthorized:false}));
  });vi.stubGlobal('fetch',send);
  const worker=new RoomAssignmentSync(pool,{apiBaseUrl:'https://example.test',token:'x'.repeat(32),leagueId:'test'});
  expect((await worker.sweep()).deferred).toBe(1);expect((await worker.sweep()).queued).toBe(0);
  await pool.query("UPDATE room_assignment_delivery SET next_attempt_at=now() WHERE acknowledged_at IS NULL");
  expect((await worker.sweep()).acknowledged).toBe(1);expect(calls[0]).toEqual(calls[1]);
  for(let i=0;i<3;i++)expect((await worker.sweep()).acknowledged).toBe(1);
  expect(calls.map(x=>x.state)).toEqual(['planned','planned','provisioning','uncertain','reported_ready']);
  expect(calls[3]?.activityId).toBe('11');expect(calls[4]?.previousRequestId).toBe(calls[3]?.requestId);
  expect((await worker.sweep()).queued).toBe(0);
  const result=await pool.query('SELECT count(*)::int AS n FROM room_assignment_delivery WHERE acknowledged_at IS NOT NULL');expect(result.rows[0].n).toBe(4);
  await expect(pool.query("UPDATE room_assignment_delivery SET request_json='{}'::jsonb")).rejects.toThrow();
 });

 it('claims teardown once, never repeats uncertain provider write, reconciles inactive by readback',async()=>{
  const s=await ready(),activation=new PostgresScrimActivation(pool,{registerPlan:vi.fn(async()=> 'a'.repeat(64)),cancelPlan:vi.fn(async()=>{})},'test','season');
  const prepared=(await activation.prepare(s,async()=>maps))!;
  await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date());
  const repo=new PostgresRoomPlanRepository(pool),at=new Date();
  const plan={planId:'teardown-test',leagueId:'test',purpose:'scrim' as const,clubId:144574,roomName:'TEST ROOM',maps:[{key:'school',uid:'school'}],settings:{},region:'ca-central',maxPlayers:16,script:'test',scalable:false,password:true};
  const room={provider:'nadeo-club',clubId:144574,apiRoomId:'11',internalRoomId:'22',name:'TEST ROOM',source:'automatic' as const,joinLink:'private-join'};
  await repo.savePlanned(plan,s.id,at);await repo.claimProvisioning(plan.planId,at);await repo.markCreated(plan.planId,room,at);await repo.markReady(plan.planId,room,at);
  const journal=await pool.query('SELECT journal_id FROM room_execution_journal WHERE plan_id=$1 ORDER BY journal_id DESC LIMIT 1',[plan.planId]);
  const deactivateConfirmed=vi.fn(async()=>{throw Error('lost response');}),readActivityState=vi.fn(async()=> 'inactive' as const);
  const teardown=new RoomTeardown(pool,{provision:vi.fn(),deactivate:vi.fn(),deactivateConfirmed,readActivityState});
  const input={leagueId:'test',planId:plan.planId,requestId:'teardown-1',expectedJournalId:journal.rows[0].journal_id,operatorId:'ops-test',reason:'Session ended',confirm:true as const,sessionEnded:true as const};
  await expect(teardown.deactivate(input)).rejects.toThrow('room_teardown_context_changed');
  await sessions.setStatus(s.id,'submitted',new Date());
  expect(await teardown.deactivate(input)).toMatchObject({state:'uncertain',providerWriteAllowed:false});
  expect(await teardown.deactivate(input)).toMatchObject({state:'already_claimed'});
  expect(deactivateConfirmed).toHaveBeenCalledTimes(1);expect((await repo.get(plan.planId))?.joinLink).toBeUndefined();
  expect(await teardown.reconcile({...input,workersQuiesced:true})).toMatchObject({state:'confirmed_inactive'});
  expect((await repo.get(plan.planId))?.status).toBe('deactivated');
  expect(readActivityState).toHaveBeenCalledTimes(1);expect(deactivateConfirmed).toHaveBeenCalledTimes(1);
  const reports:Record<string,unknown>[]=[];vi.stubGlobal('fetch',vi.fn(async(_url:URL,init:RequestInit)=>{const input=JSON.parse(String(init.body));reports.push(input);return new Response(JSON.stringify({...input,leagueId:'test',sessionId:s.id,seasonId:'season',revision:input.expectedRevision+1,source:'coordinator_reported',actorTmidNumber:null,authority:'reported_only',joinAuthorized:false}));}));
  const worker=new RoomAssignmentSync(pool,{apiBaseUrl:'https://example.test',token:'x'.repeat(32),leagueId:'test'});
  for(let n=0;n<4;n++)expect((await worker.sweep()).acknowledged).toBe(1);
  expect(reports.map(r=>r.state)).toEqual(['planned','provisioning','reported_ready','closed']);expect(reports[3]?.attestProviderClosed).toBe(true);expect((await worker.sweep()).queued).toBe(0);
 });

 it('freezes recording close only after all preceding room reports are acknowledged',async()=>{
  const s=await ready(),activation=new PostgresScrimActivation(pool,{registerPlan:vi.fn(async()=> 'a'.repeat(64)),cancelPlan:vi.fn(async()=>{})},'test','season');
  const prepared=(await activation.prepare(s,async()=>maps))!;
  await plans.activateWithPlan(s.id,prepared.assignments,prepared.maps,prepared.policyVersion,new Date());
  const repo=new PostgresRoomPlanRepository(pool),at=new Date();
  const plan={planId:'fence-test',leagueId:'test',purpose:'scrim' as const,clubId:144574,roomName:'TEST ROOM',maps:[{key:'school',uid:'school'}],settings:{},region:'ca-central',maxPlayers:16,script:'test',scalable:false,password:true};
  const room={provider:'nadeo-club',clubId:144574,apiRoomId:'11',internalRoomId:'22',name:'TEST ROOM',source:'automatic' as const,joinLink:'private-join'};
  await repo.savePlanned(plan,s.id,at);await repo.claimProvisioning(plan.planId,at);await repo.markCreated(plan.planId,room,at);
  await sessions.setStatus(s.id,'submitted',new Date());
  const opts={apiBaseUrl:'https://example.test',token:'x'.repeat(32),seasonId:'season',leagueId:'test'};
  const calls:{action:string;input:any}[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:URL,init:RequestInit)=>{
   const action=url.pathname.split('/').pop()!,input=JSON.parse(String(init.body));calls.push({action,input});
   if(action==='activate')return new Response(JSON.stringify({scrimId:s.id,status:'activated',...input}));
   if(action==='close')return new Response(JSON.stringify({scrimId:s.id,status:'closed',roomFence:input.roomFence}));
   return new Response(JSON.stringify({...input,leagueId:'test',sessionId:s.id,seasonId:'season',revision:input.expectedRevision+1,source:'coordinator_reported',actorTmidNumber:null,authority:'reported_only',joinAuthorized:false}));
  }));
  const recording=new RecordingIntakeSync(pool,opts),rooms=new RoomAssignmentSync(pool,opts);
  const reset=()=>pool.query("UPDATE scrim_recording_sync SET next_attempt_at=now() WHERE scrim_id=$1",[s.id]);
  await recording.sweep();expect(calls.map(c=>c.action)).toEqual(['activate']);
  await repo.markUncertain(plan.planId,at);
  await rooms.sweep();await reset();await recording.sweep();expect(calls.some(c=>c.action==='close')).toBe(false);
  await rooms.sweep();await rooms.sweep();await reset();await recording.sweep();
  expect(calls.map(c=>c.action)).toEqual(['activate','room-sync','room-sync','room-sync','close']);
  const close=calls[calls.length-1]!.input;expect(close.roomFence).toEqual({planId:plan.planId,revision:3,requestId:calls[3]!.input.requestId});
  await expect(repo.claimRecovery(plan.planId,at)).rejects.toThrow('scrim_room_close_fenced');
  await expect(repo.savePlanned({...plan,planId:'late-plan'},s.id,at)).rejects.toThrow('scrim_room_session_ended');
  const frozen=await pool.query('SELECT * FROM freeze_scrim_recording_room_close($1,$2)',['test',s.id]);expect(frozen.rows[0].room_request_id).toBe(close.roomFence.requestId);
 });

});
