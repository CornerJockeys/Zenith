import {expect,it} from 'vitest';
import {formatPlayerEconomy} from '../src/discord/player-economy.js';
import type {PlayerEconomySummary} from '../src/integrations/scrim-coordinator-client.js';
const base:PlayerEconomySummary={schema:'zenith.player-economy-summary.v1',seasonId:'test',division:'ML',tmidNumber:1,asOf:1000,divisions:['ML'],status:'ready',official:null,candidate:null,salary:null,automaticDecisionAllowed:false,scrimSourceCommissioned:false,eloVisibility:'private',liveRatingApplicationAvailable:false};
it('does not turn missing data into zero or eligibility denial',()=>{
 const text=formatPlayerEconomy(base);expect(text).toContain('Unassigned');expect(text).toContain('Reviewed eligibility unavailable');expect(text).not.toContain('Eligible: No');
});
it('distinguishes reviewed eligibility, real zero points and salary',()=>{
 const text=formatPlayerEconomy({...base,salary:12.5,official:{eligible:false,competitiveClearance:null,eligibleThrough:null,daysRemaining:null,warning:false},candidate:{status:'below_threshold',activePoints:0,requiredPoints:10,pointsNeeded:10,qualifyingScrims:0,pendingScrims:2,eligibleThrough:null,daysRemaining:null,warning:false,nextExpiration:null}});
 expect(text).toContain('Assigned salary: 12.5');expect(text).toContain('Eligible: No');expect(text).toContain('Points: 0 / 10');expect(text).toContain('preview — not official');expect(text).toContain('ELO remains private');
});
