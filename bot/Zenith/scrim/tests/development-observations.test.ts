import {afterEach,expect,it,vi} from 'vitest';
import {ScrimCoordinatorClient} from '../src/integrations/scrim-coordinator-client.js';

const card=(state:string,overrides:Record<string,unknown>={})=>({
 schema:'zenith.scrim-performance-card.v1',
 sessionId:'scrim-one',
 state,
 evidenceRevision:2,
 reviewRevision:null,
 scoringVerified:false,
 competitiveCreditConfirmed:false,
 recorderProgress:{state:'observational_agreement',competitiveCreditConfirmed:false},
 performance:{
  sidePoints:{A:7,B:3},
  players:[
   {tmidNumber:1,side:'A',displayName:'One',points:7,finishes:1,dnfs:0},
   {tmidNumber:2,side:'B',displayName:'Two',points:3,finishes:1,dnfs:0}
  ],
  maps:[{
   mapIndex:0,uid:'uid-1',mapLabel:'Map One',sidePoints:{A:7,B:3},roundCount:1,
   players:[
    {tmidNumber:1,side:'A',points:7,finishes:1,dnfs:0,bestTimeMs:12000,timingSamples:1},
    {tmidNumber:2,side:'B',points:3,finishes:1,dnfs:0,bestTimeMs:13000,timingSamples:1}
   ]
  }]
 },
 ...overrides
});

afterEach(()=>vi.unstubAllGlobals());
function respond(payload:unknown){
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(payload),{status:200,headers:{'Content-Type':'application/json'}})));
}

const client=()=>new ScrimCoordinatorClient('https://example.test','a'.repeat(64));

it('reads agreed development observations without inventing an official outcome',async()=>{
 respond(card('development_observations'));
 const result=await client().playerCard('scrim-one','TM1','123456789012345678');
 expect(result.state).toBe('development_observations');
 expect(result.performance?.sidePoints).toEqual({A:7,B:3});
 expect(result.performance?.outcome).toBeUndefined();
 expect(result.scoringVerified).toBe(false);
 expect(result.competitiveCreditConfirmed).toBe(false);
});

it('accepts review-needed status only without a performance projection',async()=>{
 respond(card('development_review_required',{performance:null,recorderProgress:{state:'conflict',competitiveCreditConfirmed:false}}));
 expect((await client().playerCard('scrim-one','TM1','123456789012345678')).performance).toBeNull();
});

it('fails closed on manufactured development winners or missing observational provenance',async()=>{
 for(const invalid of [
  card('development_observations',{performance:{...card('development_observations').performance,outcome:'A'}}),
  card('development_observations',{recorderProgress:undefined}),
  card('development_observations',{scoringVerified:true}),
  card('development_review_required')
 ]){
  respond(invalid);
  await expect(client().playerCard('scrim-one','TM1','123456789012345678')).rejects.toThrow('Card unavailable.');
 }
});
