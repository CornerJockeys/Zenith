const labels:Readonly<Record<string,string>>=Object.freeze({
 collecting:'Collecting evidence',closed:'Closed',cancelled:'Cancelled',none:'No evidence',awaiting_archive:'Awaiting archive',archived:'Archived',parsed:'Parsed',review_required:'Review required',not_reviewed:'Not reviewed',under_review:'Under review',stale_evidence:'Stale evidence',review_recorded:'Review recorded',reviewed_candidate:'Reviewed candidate (not official)',development_observations:'Development observations (not verified)',development_review_required:'Development observations need review',unsupported_review:'Unsupported review',unconfirmed_result:'Unconfirmed result',archive_recorded:'Archive recorded',archive_unconfirmed:'Archive unconfirmed',pending:'Pending',review:'Review required',manual:'Manual',recorder:'Recorder',unknown:'Unknown'
});
export const isConfiguredScrimGuild=(guild:string|null,configured:readonly string[])=>guild!==null&&configured.includes(guild);
export function formatScrimState(value:string):string{return Object.hasOwn(labels,value)?labels[value]:'Unknown';}
export function boundedScrimMessage(lines:string[],footer:string):string{
 const body=lines.filter(s=>s!==footer).join('\n\n'),end='\n\n'+footer;
 if(body.length+end.length<=1900)return body+end;
 const notice='\n… Display truncated.';
 return body.slice(0,1900-end.length-notice.length)+notice+end;
}
