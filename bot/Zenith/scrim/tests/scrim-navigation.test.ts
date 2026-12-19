import {expect,it} from 'vitest';
import {ScrimNavigation,historyTargets,cardTargets,type NavTarget} from '../src/discord/scrim-navigation.js';
import type {ScrimHistoryPage,ScrimPerformanceCard} from '../src/integrations/scrim-coordinator-client.js';
const scope={guildId:'guild',messageId:'message',playerId:'TM1'};
const targets:NavTarget[]=[{label:'Older',view:{kind:'history',history:[null,'cursor']}}];
it('uses opaque, single-use, owner/message/guild-scoped controls',()=>{
 const nav=new ScrimNavigation(),[id]=nav.issue(scope,targets,300100,100);
 expect(id.length).toBeLessThan(100);expect(id).not.toContain('cursor');expect(id).not.toContain('TM1');
 expect(nav.take(id,{...scope,playerId:'TM2'},101)).toBeNull();
 expect(nav.take(id,{...scope,messageId:'other'},101)).toBeNull();
 expect(nav.take(id,{...scope,guildId:'other'},101)).toBeNull();
 expect(nav.take(id,scope,101)?.view).toEqual(targets[0].view);
 expect(nav.take(id,scope,102)).toBeNull();
});
it('expires, replaces a view and bounds memory',()=>{
 const nav=new ScrimNavigation(),[old]=nav.issue(scope,targets,300100,100);
 const [newer]=nav.issue(scope,targets,300100,101);expect(nav.take(old,scope,102)).toBeNull();expect(nav.take(newer,scope,300100)).toBeNull();
 const [first]=nav.issue(scope,targets,300100,100);
 for(let i=0;i<256;i++)nav.issue({...scope,messageId:'m'+i},targets,300100,100);
 expect(nav.take(first,scope,101)).toBeNull();
});
it('builds history navigation without exposing cursors and supports returning to the same page',()=>{
 const page:ScrimHistoryPage={schema:'zenith.scrim-history.v1',hasMore:true,nextCursor:'next',sessions:[{sessionId:'s1',queueKey:'ML',policy:'development',createdAt:1,status:'closed',evidenceState:'parsed',reviewState:'review_recorded',competitiveCreditConfirmed:false}]};
 const history=[null,'current'];const nav=historyTargets(page,history);
 expect(nav.map(x=>x.label)).toEqual(['View scrim 1','Newer','Latest','Older']);
 const card=nav[0].view;if(card.kind!=='card')throw Error();
 const unavailable:ScrimPerformanceCard={schema:'zenith.scrim-performance-card.v1',sessionId:'s1',state:'under_review',evidenceRevision:1,reviewRevision:null,scoringVerified:false,competitiveCreditConfirmed:false,performance:null};
 expect(cardTargets(unavailable,card)).toEqual([{label:'Back to history',view:{kind:'history',history}}]);
 expect(historyTargets(page,Array(20).fill('current')).at(-1)?.view.history).toHaveLength(20);
});
