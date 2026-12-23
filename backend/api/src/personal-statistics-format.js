// Keep the file contract aligned with the Activity's personal statistics export.
// The cross-client regression test checks exact CSV parity.
const fields={match:['matchId','roundKey','scheduledStartAt','teamKey','mapIndex','mapUid','roundIndex','sourceStatus','reportedFinished','reportedDnf','reportedPoints','reportedRespawns'],scrim:['scrimId','queueKey','closedAt','reportedPoints','finishes','dnfs','maps','outcome']};
const cell=v=>{
 if(v==null)return '""';
 let s=String(v);
 if(typeof v==='string'&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;
 return '"'+s.replace(/"/g,'""')+'"';
};
export function personalStatisticsCsv(e){
 const meta={schema:e.schema,tmidNumber:e.tmidNumber,seasonId:e.seasonId,kind:e.kind,division:e.division,stage:e.stage,policy:e.policy,asOf:e.asOf,scope:e.coverage.scope,sourceCoverageComplete:e.coverage.sourceCoverageComplete,seasonCoverageComplete:e.coverage.seasonCoverageComplete,validatedPerformance:e.coverage.validatedPerformance,competitiveCreditAllowed:e.coverage.competitiveCreditAllowed,reviewedSessions:e.coverage.reviewedSessions};
 const cols=fields[e.kind],prefix=Object.values(meta),header=['recordType',...Object.keys(meta),...cols];
 return [header.map(cell).join(','),['coverage',...prefix,...cols.map(()=>null)].map(cell).join(','),...e.rows.map(r=>['observation',...prefix,...cols.map(k=>r[k])].map(cell).join(','))].join('\r\n')+'\r\n';
}
export function formatPersonalStatisticsFile(e,format,limit=2000000){
 if(!['csv','json'].includes(format)||!['match','scrim'].includes(e.kind))throw Error('invalid_personal_export_scope');
 const body=format==='csv'?personalStatisticsCsv(e):JSON.stringify(e)+'\n';
 const blob=new Blob([body],{type:format==='csv'?'text/csv;charset=utf-8':'application/json'});
 if(!Number.isSafeInteger(limit)||limit<1||blob.size>Math.min(limit,2000000))throw Error('personal_export_too_large');
 const slug=s=>String(s??'').replace(/[^A-Za-z0-9._-]/g,'_').slice(0,60);
 const filename=['zenith','TM'+e.tmidNumber,slug(e.seasonId),e.kind,slug(e.division),e.stage,e.policy].filter(Boolean).join('-')+'.'+format;
 return {blob,filename};
}
