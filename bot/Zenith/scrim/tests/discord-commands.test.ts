import { describe, expect, it } from 'vitest';
import { commandDefinitions } from '../src/discord/commands.js';
import { TM_SCRIM_RULES } from '../src/generated/scrim-rules.generated.js';

function queueChoiceValues(): string[] {
  const queue = commandDefinitions.find((command) => command.name === 'queue') as any;
  const join = queue?.options?.find((option: any) => option.name === 'join');
  const queueOption = join?.options?.find((option: any) => option.name === 'queue');
  return (queueOption?.choices ?? []).map((choice: any) => String(choice.value));
}

describe('Discord command definitions', () => {
  it('exposes queue, checkin, and player commands', () => {
    expect(commandDefinitions.map((command) => command.name)).toEqual(['queue', 'checkin', 'player']);
  });

  it('does not advertise inherited MLE queues when Zenith rules are disabled', () => {
    expect(TM_SCRIM_RULES.enabled).toBe(false);
    expect(queueChoiceValues()).toEqual([]);
  });

  it('makes player name required and autocomplete-enabled', () => {
    const player = commandDefinitions.find((command) => command.name === 'player') as any;
    const name = player?.options?.find((option: any) => option.name === 'name');

    expect(name?.required).toBe(true);
    expect(name?.autocomplete).toBe(true);
  });
});

import {downloadScrimAttachment} from '../src/discord/scrim-attachment.js';
it('defines explicit submission and owner receipt options',()=>{
 const queue=commandDefinitions.find(c=>c.name==='queue') as any;
 expect(queue.options.find((o:any)=>o.name==='submit').options.map((o:any)=>[o.name,o.required])).toEqual([['session',true],['file',true]]);
 expect(queue.options.find((o:any)=>o.name==='receipt').options.map((o:any)=>[o.name,o.required])).toEqual([['receipt',true]]);
});
it('restricts CDN and verifies actual bytes',async()=>{
 const file={id:'12345',name:'evidence.json',size:2,url:'https://cdn.discordapp.com/attachments/23456/12345/evidence.json'};
 const good:typeof fetch=async()=>new Response('{}');
 expect(new Uint8Array(await downloadScrimAttachment(file,good))).toEqual(new Uint8Array([123,125]));
 await expect(downloadScrimAttachment({...file,url:'https://example.com/attachments/23456/12345/evidence.json'},good)).rejects.toThrow();
 await expect(downloadScrimAttachment(file,async()=>new Response('longer'))).rejects.toThrow();
 await expect(downloadScrimAttachment({...file,size:5242881},good)).rejects.toThrow();
});

it('history is self-scoped with optional continuation only',()=>{
 const q=commandDefinitions.find(c=>c.name==='queue') as any;
 const h=q.options.find((o:any)=>o.name==='history');
 expect(h.options.map((o:any)=>[o.name,o.required])).toEqual([['cursor',false]]);
});

it('card uses an explicit session, not another player identity',()=>{
 const q=commandDefinitions.find(c=>c.name==='queue') as any;
 expect(q.options.find((o:any)=>o.name==='card').options.map((o:any)=>[o.name,o.required])).toEqual([['session',true],['map',false]]);
});

it('eligibility accepts division selection but not another player or season',()=>{
 const q=commandDefinitions.find(c=>c.name==='queue') as any;
 expect(q.options.find((o:any)=>o.name==='eligibility').options.map((o:any)=>[o.name,o.required])).toEqual([['division',false]]);
});
