// The sheet contains pseudonymized responses, not a guarantee of anonymity.
// Never send raw source rows, names, TMID, account IDs, review notes or timestamps.
const REDACTED="[redacted]";
const key=s=>typeof s==="string"&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s);
export function applicationAgeEligibility(age){
 return Number.isInteger(age)&&age>=0&&age<=120?(age<16?"under_16":"16_plus"):"unknown";
}
const parse=(v,fallback)=>{try{return JSON.parse(v??"null")??fallback}catch{return fallback}};
const escapeRegex=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&");
const normalizeText=s=>String(s).normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g,"");
export function redactRegistrationText(value,identity){
 let s=normalizeText(value);
 // Match known identity fields and names even when written with different casing.
 const known=[identity.discord_name,identity.tm_name,identity.discord_user_id,identity.tm_account_id,identity.tmio_link,identity.application_id,
  identity.accepted_tmid_number==null?null:"TM"+identity.accepted_tmid_number]
  .filter(v=>v!=null&&String(v).trim()).map(v=>normalizeText(v).trim()).sort((a,b)=>b.length-a.length);
 // Redact generic contact fields first so replacing part of a URL/email never exposes the rest.
 s=s.replace(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|(?:discord\.gg|discord(?:app)?\.com\/invite|trackmania\.io)\/[^\s<>"']+/giu,REDACTED)
  .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,REDACTED)
  .replace(/<[@#][!&]?\d+>|(?<![\p{L}\p{N}])@[\p{L}\p{N}_.-]+|[\p{L}\p{N}_.-]+#\d{4}\b/gu,REDACTED)
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,REDACTED)
  .replace(/(?<!\w)(?:\+?\d[\s().-]*){7,}\d(?!\w)/g,REDACTED)
  .replace(/\bTM\s*#?\d+\b/gi,REDACTED);
 for(const raw of known){
  const pattern=raw.length<3?"(?<![\\p{L}\\p{N}])"+escapeRegex(raw)+"(?![\\p{L}\\p{N}])":escapeRegex(raw);
  s=s.replace(new RegExp(pattern,"giu"),REDACTED);
 }
 // Keep usable text. RAW writes are mandatory; arbitrary prose can still contain identifiers.
 return s.slice(0,4000);
}
export function projectRegistrationSnapshot(row){
 if(!row||row.season_id==null||row.submitted_at==null)throw Error("registration_export_not_submitted");
 const questions=parse(row.question_schema_json,[]),answers=parse(row.answers_json,{});
 if(!Array.isArray(questions)||!answers||typeof answers!=="object"||Array.isArray(answers))throw Error("registration_export_invalid_schema");
 const seen=new Set(),out=[];
 for(const q of questions){
  if(!q||!key(q.questionKey)||seen.has(q.questionKey)||!["text","textarea","number","yes_no"].includes(q.inputType))throw Error("registration_export_invalid_schema");
  seen.add(q.questionKey);
  if(q.enabled===false)continue;
  const v=Object.hasOwn(answers,q.questionKey)?answers[q.questionKey]:null;
  let value=null;
  if(typeof v==="boolean"&&q.inputType==="yes_no")value=v;
  if(typeof v==="number"&&Number.isFinite(v)&&q.inputType==="number")value=Math.abs(v)>=1000000||String(v)===String(row.discord_user_id)?REDACTED:v;
  if(typeof v==="string"&&["text","textarea"].includes(q.inputType))value=redactRegistrationText(v,row);
  out.push({key: q.questionKey,prompt:redactRegistrationText(q.prompt??q.questionKey,row),value});
 }
 return {schema:"zenith.registration-export.v1",ageEligibility:applicationAgeEligibility(row.age_years),answers:out};
}
export async function captureRegistrationExport(db,row){
 if(!row||row.season_id==null||row.submitted_at==null||!(["submitted","under_review","accepted"].includes(row.status)||row.status==="declined"&&row.eligibility_hold_until!=null))return false;
 if(row.answers_json==null||row.question_schema_json==null)return false;
 const snapshot=JSON.stringify(projectRegistrationSnapshot(row));
 // Compare source fields and pending capture state; a concurrent resubmit/purge cannot restore obsolete content.
 const result=await db.prepare("UPDATE registration_sheet_exports SET snapshot_json=?,needs_capture=0,revision=revision+1 WHERE league_id=? AND application_id=? AND needs_capture=1 AND EXISTS(SELECT 1 FROM applications a WHERE a.application_id=registration_sheet_exports.application_id AND a.league_id=registration_sheet_exports.league_id AND a.submitted_at=? AND a.status=? AND a.answers_json=? AND a.question_schema_json=? AND a.age_years IS ? AND a.discord_name IS ? AND a.tm_name IS ? AND a.tm_account_id IS ? AND a.tmio_link IS ?)").bind(snapshot,row.league_id,row.application_id,row.submitted_at,row.status,row.answers_json,row.question_schema_json,row.age_years,row.discord_name,row.tm_name,row.tm_account_id,row.tmio_link).run();
 return Number(result.meta?.changes??0)===1;
}
// Explicitly bounded recovery; never capture mutable, unresubmitted draft edits.
export async function recoverRegistrationExportSnapshots(db,leagueId,limit=10){
 if(!Number.isInteger(limit)||limit<1||limit>20)throw Error("registration_export_invalid_limit");
 const rows=await db.prepare("SELECT a.* FROM registration_sheet_exports e JOIN applications a ON a.application_id=e.application_id AND a.league_id=e.league_id WHERE e.league_id=? AND e.needs_capture=1 AND (a.status IN('submitted','under_review','accepted') OR a.status='declined' AND a.eligibility_hold_until IS NOT NULL) AND a.answers_json IS NOT NULL AND a.question_schema_json IS NOT NULL ORDER BY e.row_id LIMIT ?").bind(leagueId,limit).all();
 let captured=0;
 for(const row of rows.results??[])try{if(await captureRegistrationExport(db,row))captured++}catch{console.warn("registration_export_capture_pending")}
 return captured;
}
export const REGISTRATION_EXPORT_HEADERS=["Anonymous reference","Season","Status","Age requirement","Responses (JSON)","Redaction"];
export function registrationExportCells(row){
 if(!row||!/^[0-9a-f]{32}$/.test(row.export_ref)||typeof row.season_id!=="string"||!["submitted","under_review","changes_requested","accepted","declined","withdrawn"].includes(row.status))throw Error("registration_export_row_invalid");
 const snap=parse(row.snapshot_json,null);
 if(snap&&(snap.schema!=="zenith.registration-export.v1"||!["under_16","16_plus","unknown"].includes(snap.ageEligibility)||!Array.isArray(snap.answers)))throw Error("registration_export_snapshot_invalid");
 // No source identifiers in outgoing cells. One opaque stable row per application, no exact age or timestamp.
 return [row.export_ref,row.season_id,row.status,snap?.ageEligibility??"unknown",snap?JSON.stringify(snap.answers):"",snap?"automatic_best_effort":row.needs_capture?"capture_pending":"unavailable_or_purged"];
}
