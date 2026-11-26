export function normalizePlayoffPolicy(v){
 if(v==null)return null;
 const key=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
 if(typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!["minimumPlayedMatches","qualifyingStage","playoffStages","partialParticipation"].includes(k))||
 !Number.isSafeInteger(v.minimumPlayedMatches)||v.minimumPlayedMatches<0||v.minimumPlayedMatches>10000||!key(v.qualifyingStage)||![null,"any_map","full_match"].includes(v.partialParticipation??null)||!Array.isArray(v.playoffStages)||!v.playoffStages.length||v.playoffStages.length>16||v.playoffStages.some(x=>!key(x)||x===v.qualifyingStage)||new Set(v.playoffStages).size!==v.playoffStages.length)throw Error("invalid_playoff_policy");
 return {minimumPlayedMatches:v.minimumPlayedMatches,qualifyingStage:v.qualifyingStage,playoffStages:[...v.playoffStages].sort(),...(v.partialParticipation==null?{}:{partialParticipation:v.partialParticipation})};
}
