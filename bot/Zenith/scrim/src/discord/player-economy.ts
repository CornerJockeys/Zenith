import type {PlayerEconomySummary} from '../integrations/scrim-coordinator-client.js';
const shown=(v:unknown)=>v===null||v===undefined?'Unavailable':String(v);
const flag=(v:boolean|null)=>v===null?'Unconfirmed':v?'Yes':'No';
export function formatPlayerEconomy(v:PlayerEconomySummary):string{
 const lines=['**Your league eligibility and salary**','Season: '+v.seasonId+' · As of <t:'+v.asOf+':f>','Assigned salary: '+(v.salary===null?'Unassigned':v.salary)+' (not a weekly cap snapshot)'];
 if(v.division===null)lines.push(v.divisions.length?'Choose a division with /queue eligibility division. Available: '+v.divisions.join(', '):'Division policy not configured.');
 else{
  lines.push('Division: '+v.division);
  if(v.official){lines.push('**Reviewed eligibility**','Eligible: '+flag(v.official.eligible)+' · Competitive clearance: '+flag(v.official.competitiveClearance),'Eligible through (ET): '+shown(v.official.eligibleThrough));if(v.official.warning)lines.push('Eligibility expiration warning.');}
  else lines.push('Reviewed eligibility unavailable for this roster scope.');
  if(v.candidate){const p=v.candidate;lines.push('**Scrim eligibility preview — not official**','Points: '+shown(p.activePoints)+' / '+shown(p.requiredPoints),'Points needed: '+shown(p.pointsNeeded)+' · Qualifying scrims: '+shown(p.qualifyingScrims),'Pending scrims: '+shown(p.pendingScrims),'Projected eligible through (ET): '+shown(p.eligibleThrough));if(p.nextExpiration)lines.push('Next point expiration: '+p.nextExpiration.expiresDate+' ET · '+p.nextExpiration.points+' points');if(p.warning)lines.push('Projected expiration warning; no automatic clearance.');}
  else lines.push('Scrim eligibility preview unavailable.');
 }
 lines.push('Scrim performance does not grant automatic eligibility, rating or salary changes. ELO remains private.');
 return lines.join('\n').slice(0,1900);
}
