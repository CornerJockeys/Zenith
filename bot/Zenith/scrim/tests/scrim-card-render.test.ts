import {describe,expect,it} from 'vitest';
import sharp from 'sharp';
import {buildScrimCardSvg,renderScrimCardPng} from '../src/community-card/scrim-render.js';
import type {ScrimPerformanceCard} from '../src/integrations/scrim-coordinator-client.js';
const players=[{tmidNumber:1,displayName:'A <&>',side:'A',points:8,finishes:2,dnfs:0},{tmidNumber:2,displayName:'B driver',side:'B',points:4,finishes:2,dnfs:0}];
const map={mapIndex:0,uid:'same-uid',mapLabel:'Map <one>',sidePoints:{A:4,B:2},roundCount:1,players:players.map((p,i)=>({tmidNumber:p.tmidNumber,side:p.side,points:p.points/2,finishes:1,dnfs:0,bestTimeMs:i===0?42123:null,timingSamples:i===0?1:0}))};
const card:ScrimPerformanceCard={schema:'zenith.scrim-performance-card.v1',sessionId:'scrim-example',state:'reviewed_candidate',evidenceRevision:3,reviewRevision:1,scoringVerified:false,competitiveCreditConfirmed:false,performance:{sidePoints:{A:8,B:4},outcome:'A',players,maps:[map,{...map,mapIndex:1}]}};
describe('scrim card graphics',()=>{
 it('renders both sides, repeated map occurrences, escaped names and revision disclaimer',async()=>{
  const svg=buildScrimCardSvg(card,1);
  expect(svg).toContain('A &lt;&amp;&gt;');expect(svg).toContain('2. Map &lt;one&gt;');expect(svg).toContain('NO OFFICIAL SCORING OR COMPETITIVE CREDIT');
  const png=await renderScrimCardPng(card,1);const metadata=await sharp(png).metadata();expect(metadata.format).toBe('png');expect(metadata.width).toBe(1600);
 });
 it('shows known best times and unknown times on selected map only',async()=>{
  const svg=buildScrimCardSvg(card,1,2);expect(svg).toContain('MAP 2');expect(svg).toContain('0:42.123');expect(svg).toContain('0/1');expect(svg).toContain('—');
  expect((await sharp(await renderScrimCardPng(card,1,2)).metadata()).format).toBe('png');
 });
 it('refuses held/unavailable states, nonparticipants and invalid map occurrences',()=>{
  expect(()=>buildScrimCardSvg({...card,state:'under_review',performance:null},1)).toThrow();
  expect(()=>buildScrimCardSvg(card,9)).toThrow();expect(()=>buildScrimCardSvg(card,1,3)).toThrow();
 });
 it('bounds maximum-sized card and includes last map occurrence',async()=>{
  const all=Array.from({length:64},(_,i)=>({tmidNumber:i+1,displayName:'Driver '+(i+1),side:i<32?'A':'B',points:32,finishes:32,dnfs:0}));
  const many={...card,performance:{sidePoints:{A:1024,B:1024},outcome:'draw',players:all,maps:Array.from({length:32},(_,i)=>({...map,mapIndex:i,mapLabel:'Track '+(i+1),sidePoints:{A:32,B:32},players:all.map(r=>({...r,points:1,finishes:1,bestTimeMs:null,timingSamples:0}))}))}};
  expect(buildScrimCardSvg(many,64)).toContain('32. Track 32');const metadata=await sharp(await renderScrimCardPng(many,64)).metadata();expect(metadata.height).toBeLessThan(3000);
 });
});
