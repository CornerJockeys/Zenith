import {parseDevelopmentQueueConfig} from '../src/config/development-queue.js';
import type {DevelopmentQueueConfig} from '../src/config/development-queue.js';
import { describe, expect, it, vi } from 'vitest';
import type {ScrimAdmissionCheck} from '../src/core/queue-service.js';
// Explicit synthetic queue/map configuration; production placeholders remain disabled.
vi.mock('../src/generated/scrim-rules.generated.js',()=>({TM_SCRIM_RULES:{queueSize:4,mapsPerScrim:1}}));
vi.mock('../src/generated/scrim-maps.generated.js',()=>({TM_SCRIM_MAPS:{queueVariants:{AL:'test',CL:'test',ML:'test'},policy:{historyDays:1,candidateFraction:1,minCandidatePoolSize:1},maps:[{key:'test',active:true,variants:{test:{uid:'test',name:'Synthetic'}}}]}}));
import type { DomainEvent, EventOutbox, QueueRepository, ScrimRepository } from '../src/core/contracts.js';
import { QueueService } from '../src/core/queue-service.js';
import type { QueueEntry, ScrimSession, ScrimStatus } from '../src/core/types.js';

class MemoryQueueRepository implements QueueRepository {
  entries: Array<QueueEntry & { leftAt: Date | null }> = [];

  async enqueue(entry: QueueEntry): Promise<void> {
    this.entries.push({ ...entry, leftAt: null });
  }

  async remove(entryId: string, leftAt: Date): Promise<boolean> {
    const entry = this.entries.find((candidate) => candidate.id === entryId && candidate.leftAt === null);
    if (!entry) return false;
    entry.leftAt = leftAt;
    return true;
  }

  async listActive(leagueId: string, queueKey: string): Promise<QueueEntry[]> {
    return this.entries
      .filter((entry) => entry.leagueId === leagueId && entry.queueKey === queueKey && entry.leftAt === null)
      .map(({ leftAt: _leftAt, ...entry }) => entry);
  }
}

class MemoryScrimRepository implements ScrimRepository {
  sessions = new Map<string, ScrimSession>();

  constructor(private readonly queueRepository: MemoryQueueRepository) {}

  async create(session: ScrimSession): Promise<void> {
    this.sessions.set(session.id, structuredClone(session));
  }

  async formFromQueue(
    leagueId: string,
    queueKey: string,
    queueSize: number,
    scrimId: string,
    formedAt: Date,
    observeSelection?: (entryIds: readonly string[]) => void,
  ): Promise<ScrimSession | null> {
    const active = await this.queueRepository.listActive(leagueId, queueKey);
    const selected = [...active]
      .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime())
      .slice(0, queueSize);
    observeSelection?.(selected.map(e=>e.id));
    if (selected.length < queueSize) return null;

    const session: ScrimSession = {
      id: scrimId,
      leagueId,
      queueKey,
      status: 'checkin',
      participants: selected.map((entry, index) => ({
        playerId: entry.playerId,
        discordUserId: entry.discordUserId,
        slot: index + 1,
        checkedInAt: null,
      })),
      createdAt: formedAt,
      startedAt: null,
      completedAt: null,
    };

    this.sessions.set(scrimId, structuredClone(session));
    for (const entry of selected) {
      await this.queueRepository.remove(entry.id, formedAt);
    }
    return structuredClone(session);
  }

  async get(scrimId: string): Promise<ScrimSession | null> {
    const session = this.sessions.get(scrimId);
    return session ? structuredClone(session) : null;
  }

  async findCurrentByPlayer(leagueId: string, playerId: string): Promise<ScrimSession | null> {
    const sessions = [...this.sessions.values()]
      .filter((session) => session.leagueId === leagueId)
      .filter((session) => session.status === 'checkin')
      .filter((session) => session.participants.some((participant) => participant.playerId === playerId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    if (sessions.length > 1) throw Error('Multiple scrims are accepting your check-in.');
    return sessions[0] ? structuredClone(sessions[0]) : null;
  }

  async listCheckinBefore(leagueId: string, before: Date): Promise<ScrimSession[]> {
    return [...this.sessions.values()]
      .filter((session) => session.leagueId === leagueId)
      .filter((session) => session.status === 'checkin' && session.createdAt.getTime() <= before.getTime())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((session) => structuredClone(session));
  }

  async cancelCheckin(scrimId: string, cancelledAt: Date): Promise<boolean> {
    const session = this.sessions.get(scrimId);
    if (!session || session.status !== 'checkin') return false;
    session.status = 'cancelled';
    session.completedAt = cancelledAt;
    return true;
  }

  async setStatus(scrimId: string, status: ScrimStatus, at: Date): Promise<void> {
    const session = this.sessions.get(scrimId);
    if (!session) return;
    session.status = status;
    if (status === 'active') session.startedAt = at;
    if (status === 'verified' || status === 'cancelled') session.completedAt = at;
  }

  async checkIn(scrimId: string, playerId: string, checkedInAt: Date): Promise<boolean> {
    const session = this.sessions.get(scrimId);
    const participant = session?.participants.find((candidate) => candidate.playerId === playerId);
    if (session?.status !== 'checkin' || !participant || participant.checkedInAt) return false;
    participant.checkedInAt = checkedInAt;
    return true;
  }
}

class MemoryOutbox implements EventOutbox {
  events: DomainEvent[] = [];

  async publish(event: DomainEvent): Promise<void> {
    this.events.push(event);
  }
}

function harness(admissionCheck?:ScrimAdmissionCheck,developmentQueue?:DevelopmentQueueConfig,operationalState?: (leagueId:string)=>Promise<import('../src/core/queue-service.js').ScrimOperationalState>) {
  const queueRepository = new MemoryQueueRepository();
  const scrimRepository = new MemoryScrimRepository(queueRepository);
  const outbox = new MemoryOutbox();
  let tick = 0;
  let id = 0;
  const base = Date.UTC(2026, 8, 5, 2, 0, 0);
  const service = new QueueService({
    queueRepository,
    scrimRepository,
    outbox,
    admissionCheck,
    developmentQueue,
    operationalState,
    now: () => new Date(base + tick++ * 1000),
    newId: () => `id-${++id}`,
  });
  return { service, queueRepository, scrimRepository, outbox };
}

describe('QueueService', () => {
  it('reports bounded progress for the joining entry, including formation', async()=>{
    const {service}=harness(undefined,parseDevelopmentQueueConfig([{key:'m',uid:'m',name:'Map'}]));
    for(let players=1;players<=4;players++){
      const r=await service.join({leagueId:'Zenith',queueKey:'development',playerId:'p'+players,discordUserId:'d'+players});
      expect(r.queueProgress).toEqual({players,capacity:4});
      expect(Boolean(r.formedScrim)).toBe(players===4);
    }
  });
  it('does not attach an earlier FIFO group count to a joining player', async()=>{
    const {service,queueRepository}=harness(undefined,parseDevelopmentQueueConfig([{key:'m',uid:'m',name:'Map'}]));
    for(let i=1;i<=4;i++)await queueRepository.enqueue({id:'old'+i,leagueId:'Zenith',queueKey:'development',playerId:'old'+i,discordUserId:'d'+i,joinedAt:new Date(0)});
    const r=await service.join({leagueId:'Zenith',queueKey:'development',playerId:'new',discordUserId:'new'});
    expect(r.formedScrim?.participants.map(p=>p.playerId)).not.toContain('new');
    expect(r.queueProgress).toBeNull();
    expect((await queueRepository.listActive('Zenith','development')).map(e=>e.playerId)).toEqual(['new']);
  });
  it('rejects duplicate active queue entries', async () => {
    const { service } = harness();
    await service.join({ leagueId: 'MLE', queueKey: 'AL', playerId: 'p1', discordUserId: 'd1' });

    await expect(
      service.join({ leagueId: 'MLE', queueKey: 'AL', playerId: 'p1', discordUserId: 'd1' }),
    ).rejects.toThrow('already queued');
  });

  it('retries existing queue formation without inserting or changing queue position', async () => {
    const {service,queueRepository,outbox}=harness();
    const input={leagueId:'MLE',queueKey:'AL',playerId:'p1',discordUserId:'d1'};
    await service.join(input);
    const original=await queueRepository.listActive('MLE','AL');
    await expect(service.retryFormation({...input,discordUserId:'wrong'})).rejects.toThrow('not currently queued');
    expect(await service.retryFormation(input)).toBeNull();
    expect(await queueRepository.listActive('MLE','AL')).toEqual(original);
    expect(outbox.events.filter(e=>e.topic==='queue.joined')).toHaveLength(1);
  });

  it('forms a four-player scrim in FIFO order and consumes those queue entries', async () => {
    const { service, queueRepository, outbox } = harness();

    for (let i = 1; i <= 4; i += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'AL',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });

      if (i < 4) expect(result.formedScrim).toBeNull();
      else {
        expect(result.formedScrim?.status).toBe('checkin');
        expect(result.formedScrim?.participants.map((participant) => participant.playerId)).toEqual([
          'p1',
          'p2',
          'p3',
          'p4',
        ]);
      }
    }

    expect(await queueRepository.listActive('MLE', 'AL')).toEqual([]);
    expect(outbox.events.some((event) => event.topic === 'scrim.formed')).toBe(true);
  });

  it('leaves a queue without affecting other entries', async () => {
    const { service, queueRepository } = harness();
    await service.join({ leagueId: 'MLE', queueKey: 'CL', playerId: 'p1', discordUserId: 'd1' });
    await service.join({ leagueId: 'MLE', queueKey: 'CL', playerId: 'p2', discordUserId: 'd2' });

    expect(await service.leave('MLE', 'CL', 'p1')).toBe(true);
    expect((await queueRepository.listActive('MLE', 'CL')).map((entry) => entry.playerId)).toEqual(['p2']);
    expect(await service.leave('MLE', 'CL', 'missing')).toBe(false);
  });

  it('starts a scrim only after all four participants check in', async () => {
    const { service } = harness();
    let scrimId = '';

    for (let i = 1; i <= 4; i += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'ML',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });
      if (result.formedScrim) scrimId = result.formedScrim.id;
    }

    for (let i = 1; i <= 3; i += 1) {
      const scrim = await service.checkIn(scrimId, `p${i}`);
      expect(scrim.status).toBe('checkin');
    }

    const started = await service.checkIn(scrimId, 'p4');
    expect(started.status).toBe('active');
    expect(started.startedAt).not.toBeNull();
  });

  it('finds the current scrim when a player checks in without a scrim id', async () => {
    const { service } = harness();
    for (let i = 1; i <= 4; i += 1) {
      await service.join({
        leagueId: 'MLE',
        queueKey: 'AL',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });
    }

    const checkedIn = await service.checkInCurrent('MLE', 'p1');
    expect(checkedIn.participants.find((participant) => participant.playerId === 'p1')?.checkedInAt).not.toBeNull();
  });

  it('rejects ambiguous or wrong-owner check-in and emits only one event on concurrent retry', async () => {
    const {service,scrimRepository,outbox}=harness();
    for(let i=1;i<=4;i++) await service.join({leagueId:'MLE',queueKey:'AL',playerId:'p'+i,discordUserId:'d'+i});
    const session=[...scrimRepository.sessions.values()][0]!;
    await expect(service.checkInCurrent('MLE','p1','wrong')).rejects.toThrow('not a participant');
    await scrimRepository.create({...session,id:'overlap'});
    await expect(service.checkInCurrent('MLE','p1','d1')).rejects.toThrow('Multiple scrims');
    expect(outbox.events.filter(e=>e.topic==='scrim.checked_in')).toHaveLength(0);
    await scrimRepository.cancelCheckin('overlap',new Date());
    await Promise.all([service.checkInCurrent('MLE','p1','d1'),service.checkInCurrent('MLE','p1','d1')]);
    expect(outbox.events.filter(e=>e.topic==='scrim.checked_in')).toHaveLength(1);
  });

  it('cancels expired check-in sessions and records missing players', async () => {
    const { service, scrimRepository, outbox } = harness();
    let scrimId = '';
    for (let i = 1; i <= 4; i += 1) {
      const result = await service.join({
        leagueId: 'MLE',
        queueKey: 'CL',
        playerId: `p${i}`,
        discordUserId: `d${i}`,
      });
      if (result.formedScrim) scrimId = result.formedScrim.id;
    }

    await service.checkIn(scrimId, 'p1');
    const session = scrimRepository.sessions.get(scrimId)!;
    session.createdAt = new Date(Date.UTC(2026, 8, 5, 1, 0, 0));

    const cancelled = await service.cancelExpiredCheckins('MLE', 10 * 60 * 1000);
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]?.status).toBe('cancelled');
    expect(outbox.events.at(-1)).toMatchObject({
      topic: 'scrim.checkin_expired',
      payload: {
        checkedInPlayerIds: ['p1'],
        missingPlayerIds: ['p2', 'p3', 'p4'],
      },
    });

    const repeated = await service.cancelExpiredCheckins('MLE', 10 * 60 * 1000);
    expect(repeated).toEqual([]);
  });
});

describe('canonical admission',()=>{
 it('blocks queue insertion before any write or outbox event',async()=>{
  const {service,queueRepository,outbox}=harness(async()=>{throw Error('denied');});
  await expect(service.join({leagueId:'test',queueKey:'AL',playerId:'p1',discordUserId:'d1'})).rejects.toThrow('denied');
  expect(queueRepository.entries).toEqual([]);expect(outbox.events).toEqual([]);
 });
 it('rechecks earlier participants before activation and permits a retry without duplicate check-in events',async()=>{
  let deny=false;
  const {service,outbox,scrimRepository}=harness(async(_l,_q,players)=>{if(deny&&players.length===4)throw Error('field denied');});
  let id='';
  for(let i=1;i<=4;i++){const x=await service.join({leagueId:'test',queueKey:'AL',playerId:'p'+i,discordUserId:'d'+i});if(x.formedScrim)id=x.formedScrim.id;}
  for(let i=1;i<=3;i++)await service.checkIn(id,'p'+i);
  deny=true;await expect(service.checkIn(id,'p4')).rejects.toThrow('field denied');
  expect((await scrimRepository.get(id))?.status).toBe('checkin');
  expect(outbox.events.filter(x=>x.topic==='scrim.started')).toHaveLength(0);
  deny=false;expect((await service.checkIn(id,'p4')).status).toBe('active');
  expect(outbox.events.filter(x=>x.topic==='scrim.checked_in')).toHaveLength(4);
  expect(outbox.events.filter(x=>x.topic==='scrim.started')).toHaveLength(1);
 });
});

describe('explicit four-player development queue',()=>{
 it('requires actual supplied maps and rejects duplicates or extra scoring settings',()=>{
  const map={key:'fixture-a',uid:'synthetic-a',name:'Fixture A'};
  for(const value of [null,[],[map,map],[map,{...map,key:'fixture-b'}],[{...map,points:1}],[{...map,uid:''}]])expect(()=>parseDevelopmentQueueConfig(value)).toThrow();
  const config=parseDevelopmentQueueConfig([map,{key:'fixture-b',uid:'synthetic-b',name:'Fixture B'}]);
  expect(config.queueSize).toBe(4);expect(config.queueKey).toBe('development');
  expect(config.maps.map(m=>[m.order,m.uid])).toEqual([[1,'synthetic-a'],[2,'synthetic-b']]);
  expect(Object.isFrozen(config.maps[0])).toBe(true);
 });
 it('forms only the configured queue and freezes explicit ordered maps after four check-ins',async()=>{
  const config=parseDevelopmentQueueConfig([{key:'fixture-b',uid:'synthetic-b',name:'Fixture B'},{key:'fixture-a',uid:'synthetic-a',name:'Fixture A'}]);
  const {service,outbox,queueRepository}=harness(undefined,config);
  await expect(service.join({leagueId:'test',queueKey:'AL',playerId:'p1',discordUserId:'d1'})).rejects.toThrow('development queue');
  expect(queueRepository.entries).toHaveLength(0);
  let id='';
  for(let i=1;i<=4;i++){
   const r=await service.join({leagueId:'test',queueKey:'development',playerId:'p'+i,discordUserId:'d'+i});
   if(i<4)expect(r.formedScrim).toBeNull();else id=r.formedScrim!.id;
  }
  for(let i=1;i<=3;i++)expect((await service.checkIn(id,'p'+i)).status).toBe('checkin');
  expect((await service.checkIn(id,'p4')).status).toBe('active');
  const event=outbox.events.find(e=>e.topic==='scrim.started')!;
  expect(event.payload).toMatchObject({maps:config.maps,sideAssignments:[{playerId:'p1',side:'A'},{playerId:'p2',side:'A'},{playerId:'p3',side:'B'},{playerId:'p4',side:'B'}],roomPlanId:null});
 });
});

describe('operational shutoff',()=>{
 it('preserves departures and blocks new admissions and retries during pause or outage',async()=>{
  let state:'enabled'|'paused'|'disabled'='enabled',outage=false;
  const {service,queueRepository}=harness(undefined,undefined,async()=>{if(outage)throw Error('offline');return state;});
  const input={leagueId:'test',queueKey:'AL',playerId:'p1',discordUserId:'d1'};
  await service.join(input);
  for(const mode of ['paused','disabled'] as const){
   state=mode;
   await expect(service.join({...input,playerId:'p2'})).rejects.toThrow('paused or disabled');
   await expect(service.retryFormation(input)).rejects.toThrow('paused or disabled');
  }
  outage=true;
  await expect(service.join({...input,playerId:'p2'})).rejects.toThrow('paused or disabled');
  expect(await service.leave('test','AL','p1')).toBe(true);
  expect(await queueRepository.listActive('test','AL')).toEqual([]);
 });
 it('permits existing check-ins during pause and freezes them during disable',async()=>{
  let state:'enabled'|'paused'|'disabled'='enabled';
  const {service,scrimRepository}=harness(undefined,undefined,async()=>state);
  let id='';
  for(let i=1;i<=4;i++){const r=await service.join({leagueId:'test',queueKey:'AL',playerId:'p'+i,discordUserId:'d'+i});if(r.formedScrim)id=r.formedScrim.id;}
  state='disabled';
  await expect(service.checkIn(id,'p1')).rejects.toThrow('disabled');
  expect(await service.cancelExpiredCheckins('test',1)).toEqual([]);
  expect((await scrimRepository.get(id))?.participants.every(p=>p.checkedInAt===null)).toBe(true);
  state='paused';
  for(let i=1;i<=4;i++)await service.checkIn(id,'p'+i);
  expect((await scrimRepository.get(id))?.status).toBe('active');
 });
});
