import {afterAll,afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {RecordingIntakeSync} from '../src/integrations/recording-intake-sync.js';
import {PostgresScrimActivation} from '../src/integrations/postgres-scrim-activation.js';
import {PostgresScrimRepository} from '../src/persistence/postgres-repositories.js';
import {PostgresMatchPlanRepository} from '../src/persistence/postgres-match-plan-repository.js';
import {createPool} from '../src/persistence/pool.js';
import type {ScrimSession} from '../src/core/types.js';
const url=process.env.DATABASE_URL?.trim();
const describeDb=url?describe:describe.skip;
describeDb('registered scrim activation',()=>{
 const pool=createPool(url!);
 const sessions=new PostgresScrimRepository(pool),plans=new PostgresMatchPlanRepository(pool,true);
 const make=():ScrimSession=>({id:'plan-test',leagueId:'test',queueKey:'test',status:'checkin',participants:[1,2,3,4].map(slot=>({playerId:'TM'+slot,discordUserId:'123450'+slot,slot,checkedInAt:null})),createdAt:new Date(),startedAt:null,completedAt:null});
 const maps=[{order:1,key:'school',uid:'school',name:'School'}];
 beforeEach(async()=>{await pool.query('TRUNCATE scrim_sessions CASCADE');});
 afterAll(async()=>{await pool.end();});
 afterEach(()=>vi.unstubAllGlobals());
 async function ready(){const s=make();await sessions.create(s);for(const p of s.participants)await sessions.checkIn(s.id,p.playerId,new Date());return (await sessions.get(s.id))!;}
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
  const sync=await pool.query('SELECT registered_at,season_id,policy FROM scrim_recording_sync WHERE scrim_id=$1',[s.id]);expect(sync.rows[0]).toMatchObject({season_id:'season',policy:'development'});expect(sync.rows[0].registered_at).toBeTruthy();
  const record=await pool.query('SELECT * FROM scrim_activation_delivery WHERE scrim_id=$1',[s.id]);
  expect(record.rows[0]).toMatchObject({plan_sha256:'a'.repeat(64),confirmed_at:null});
  const send=vi.fn(async (url:URL,init:RequestInit)=>{
    const input=JSON.parse(String(init.body));
    if(url.pathname.endsWith('/activate'))return new Response(JSON.stringify({scrimId:s.id,status:'activated',...input}));
    if(url.pathname.endsWith('/close'))return new Response(JSON.stringify({scrimId:s.id,status:'closed'}));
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
});
