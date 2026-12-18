import {expect,it,vi} from 'vitest';
import type {ChatInputCommandInteraction} from 'discord.js';
import {ScrimNavigation,showScrimView} from '../src/discord/scrim-navigation.js';
import type {ScrimPerformanceCard} from '../src/integrations/scrim-coordinator-client.js';

vi.mock('../src/community-card/scrim-render.js',()=>({renderScrimCardPng:vi.fn(async()=>{throw Error('Nonofficial render must not run');})}));

it('shows unverified development awards in Discord without a winner, credit or official card',async()=>{
 const observation:ScrimPerformanceCard={
  schema:'zenith.scrim-performance-card.v1',sessionId:'scrim-one',
  state:'development_observations',evidenceRevision:1,reviewRevision:null,
  scoringVerified:false,competitiveCreditConfirmed:false,
  recorderProgress:{state:'observational_agreement',competitiveCreditConfirmed:false},
  performance:{
   sidePoints:{A:7,B:3},
   players:[
    {tmidNumber:1,side:'A',displayName:'One',points:7,finishes:1,dnfs:0},
    {tmidNumber:2,side:'B',displayName:'Two',points:3,finishes:1,dnfs:0}
   ],
   maps:[{
    mapIndex:0,uid:'map-one',mapLabel:'Map One',sidePoints:{A:7,B:3},roundCount:1,
    players:[
     {tmidNumber:1,side:'A',points:7,finishes:1,dnfs:0,bestTimeMs:12000,timingSamples:1},
     {tmidNumber:2,side:'B',points:3,finishes:1,dnfs:0,bestTimeMs:13000,timingSamples:1}
    ]
   }]
  }
 };
 const editReply=vi.fn(async(_response:unknown)=>({}));
 const interaction={editReply} as unknown as ChatInputCommandInteraction;
 await showScrimView(interaction,{
  playerHistory:async()=>{throw Error('Not used');},
  playerCard:async()=>observation
 },new ScrimNavigation(),{guildId:'guild',messageId:'message',playerId:'TM1'},'123456789012345678',{kind:'card',sessionId:'scrim-one',map:null,history:[null]});
 expect(editReply).toHaveBeenCalledOnce();
 const rendered=editReply.mock.calls[0][0] as {content:string;files?:unknown;allowedMentions:{parse:string[]}};
 expect(rendered.content).toContain('Development observations (not verified scoring)');
 expect(rendered.content).toContain('individual awards');
 expect(rendered.content).toContain('No official scoring or competitive credit confirmed.');
 expect(rendered.content).not.toContain('Winner:');
 expect(rendered.files).toBeUndefined();
 expect(rendered.allowedMentions.parse).toEqual([]);
});
