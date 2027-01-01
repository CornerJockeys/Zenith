import type { PlannedScrimMap } from '../core/match-plan.js';

export const DEVELOPMENT_QUEUE_KEY='development';
export interface DevelopmentQueueConfig {
 readonly queueKey: typeof DEVELOPMENT_QUEUE_KEY | 'pilot';
 readonly queueSize: 4;
 readonly ffa?: true;
 readonly maps: readonly Readonly<PlannedScrimMap>[];
}
const validText=(s:unknown,max:number):s is string=>typeof s==='string'&&s.length>0&&s.length<=max&&s.trim()===s&&!/[\u0000-\u001f\u007f]/.test(s);

// Explicit ordered map pool for the no-credit four-player acceptance run.
// No production division, rating, points, or minimum-round policy inferred.
export function parseDevelopmentQueueConfig(value:unknown):DevelopmentQueueConfig {
 if(!Array.isArray(value)||value.length<1||value.length>32)throw Error('Supply 1–32 development scrim maps');
 const keys=new Set<string>(),uids=new Set<string>();
 const maps=value.map((m:unknown,i)=>{
  if(!m||typeof m!=='object'||Array.isArray(m))throw Error('Invalid development map');
  const v=m as Record<string,unknown>;
  if(Object.keys(v).sort().join(',')!=='key,name,uid'||typeof v.key!=='string'||! /^[A-Za-z0-9._:-]{1,120}$/.test(v.key)||!validText(v.uid,120)||!validText(v.name,160)||keys.has(v.key)||uids.has(v.uid))throw Error('Invalid or duplicate development map');
  keys.add(v.key);uids.add(v.uid);
  return Object.freeze({order:i+1,key:v.key,uid:v.uid,name:v.name});
 });
 return Object.freeze({queueKey:DEVELOPMENT_QUEUE_KEY,queueSize:4,maps:Object.freeze(maps)});
}
