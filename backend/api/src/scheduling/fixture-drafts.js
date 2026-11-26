import {getSeasonCalendar,validateManualRegularFixture} from "./calendar-service.js";
import {queueScheduleNotice} from "./notification-outbox.js";
const fail=code=>{throw Error(code);};
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const draftKey=x=>typeof x==="string"&&/^[0-9a-f-]{36}$/.test(x);
const timestamp=()=>Math.floor(Date.now()/1000);
const fields=["seasonId","stage","roundKey","division","homeTeamKey","awayTeamKey","scheduledStartAt","roomNumber"];
export function normalizeFixtureDraft(input){
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!fields.includes(k)))fail("invalid_draft_fields");
 const out={};
 for(const k of fields){
  const v=input[k];
  if(v==null||v===""){out[k]=null;continue;}
  if(k==="scheduledStartAt"){if(!Number.isSafeInteger(v)||v<=0)fail("invalid_scheduled_time");out[k]=v;continue;}
  if(k==="roomNumber"){if(typeof v!=="string"||!v.trim()||v.trim().length>64||/[\x00-\x1f\x7f]/.test(v))fail("invalid_room_number");out[k]=v.trim();continue;}
  if(!token(v))fail("invalid_draft_fields");out[k]=v;
 }
 if(out.homeTeamKey&&out.homeTeamKey===out.awayTeamKey)fail("invalid_match_teams");
 return out;
}
function project(row){return {draftId:row.draft_id,revision:Number(row.revision),status:row.match_id?"published":row.status,fields:JSON.parse(row.fields_json),actorTmid:Number(row.actor_tmid_number),createdAt:Number(row.created_at),matchId:row.match_id??null};}
async function current(db,leagueId,id){
 if(!draftKey(id))fail("invalid_draft_id");
 const row=await db.prepare("SELECT r.*,p.match_id FROM fixture_draft_revisions r LEFT JOIN fixture_draft_publications p ON p.league_id=r.league_id AND p.draft_id=r.draft_id WHERE r.league_id=? AND r.draft_id=? ORDER BY r.revision DESC LIMIT 1").bind(leagueId,id).first();
 if(!row)fail("draft_not_found");return project(row);
}
export async function listFixtureDrafts(db,leagueId,input={}){
 const after=input?.after??"";
 if(after!==""&&!draftKey(after))fail("invalid_draft_id");
 const {results}=await db.prepare("SELECT r.*,p.match_id FROM fixture_draft_revisions r LEFT JOIN fixture_draft_publications p ON p.league_id=r.league_id AND p.draft_id=r.draft_id WHERE r.league_id=? AND r.draft_id>? AND r.revision=(SELECT MAX(x.revision) FROM fixture_draft_revisions x WHERE x.league_id=r.league_id AND x.draft_id=r.draft_id) ORDER BY r.draft_id LIMIT 101").bind(leagueId,after).all();
 const rows=results??[],items=rows.slice(0,100).map(project);
 return {drafts:items,nextCursor:rows.length>100?items.at(-1).draftId:null};
}
export async function saveFixtureDraft(db,leagueId,actor,input){
 if(!Number.isSafeInteger(input?.expectedRevision)||input.expectedRevision<0)fail("invalid_draft_revision");
 const id=input.draftId??crypto.randomUUID(),revision=input.expectedRevision+1;
 if(!draftKey(id))fail("invalid_draft_id");
 if(input.draftId){
  const old=await current(db,leagueId,id);
  if(old.status!=="draft")fail("draft_closed");
  if(old.revision!==input.expectedRevision)fail("draft_revision_conflict");
 }else if(input.expectedRevision!==0)fail("draft_revision_conflict");
 const data=normalizeFixtureDraft(input.fields);
 await db.prepare("INSERT INTO fixture_draft_revisions(league_id,draft_id,revision,status,fields_json,actor_tmid_number,created_at) VALUES(?,?,?,'draft',?,?,?)").bind(leagueId,id,revision,JSON.stringify(data),actor,timestamp()).run();
 return current(db,leagueId,id);
}
export async function cancelFixtureDraft(db,leagueId,actor,input){
 if(input?.confirm!==true)fail("draft_confirmation_required");
 const old=await current(db,leagueId,input.draftId);
 if(old.status==="cancelled"&&old.revision===input.expectedRevision+1)return old;
 if(old.status!=="draft")fail("draft_closed");
 if(old.revision!==input.expectedRevision)fail("draft_revision_conflict");
 await db.prepare("INSERT INTO fixture_draft_revisions(league_id,draft_id,revision,status,fields_json,actor_tmid_number,created_at) VALUES(?,?,?,'cancelled',?,?,?)").bind(leagueId,old.draftId,old.revision+1,JSON.stringify(old.fields),actor,timestamp()).run();
 return current(db,leagueId,old.draftId);
}
async function inspect(db,leagueId,draft){
 const f=draft.fields,missing=["seasonId","roundKey","division","homeTeamKey","awayTeamKey"].filter(k=>!f[k]);
 const stage=f.stage??"regular";
 const issues=[...missing.map(k=>"missing_"+k)];
 if(missing.length)return {ready:false,issues,calendarRevision:0};
 const s=await db.prepare("SELECT status FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,f.seasonId).first();
 if(!s||!["planned","registration","active"].includes(s.status))issues.push("season_not_editable");
 const count=await db.prepare("SELECT COUNT(*) AS n FROM franchises WHERE league_id=? AND status='active' AND franchise_key IN(?,?)").bind(leagueId,f.homeTeamKey,f.awayTeamKey).first();
 if(Number(count?.n)!==2)issues.push("inactive_fixture_team");
 if(issues.length)return {ready:false,issues,calendarRevision:0};
 const calendar=await getSeasonCalendar(db,leagueId,f.seasonId);
 if(stage==="regular"){
  try{await validateManualRegularFixture(db,leagueId,f);}catch(error){issues.push(error.message);}
  const w=calendar.config?.weeks?.find(w=>w.key===f.roundKey&&w.kind==="regular");
  if(w&&f.scheduledStartAt!=null&&(f.scheduledStartAt<w.startsAt||f.scheduledStartAt>=w.endsAt))issues.push("outside_competitive_window");
 }
 const dup=await db.prepare("SELECT match_id FROM matches WHERE league_id=? AND season_id=? AND stage=? AND round_key=? AND division=? AND ((home_team_key=? AND away_team_key=?) OR (home_team_key=? AND away_team_key=?)) AND status<>'cancelled' LIMIT 1").bind(leagueId,f.seasonId,stage,f.roundKey,f.division,f.homeTeamKey,f.awayTeamKey,f.awayTeamKey,f.homeTeamKey).first();
 if(dup)issues.push("duplicate_fixture");
 return {ready:issues.length===0,issues,calendarRevision:calendar.revision};
}
export async function previewFixtureDraft(db,leagueId,input){
 const d=await current(db,leagueId,input?.draftId);
 if(d.status!=="draft")fail("draft_closed");
 if(d.revision!==input.expectedRevision)fail("draft_revision_conflict");
 return {...d,...await inspect(db,leagueId,d)};
}
export async function publishFixtureDraft(db,leagueId,actor,input){
 if(input?.confirm!==true)fail("draft_confirmation_required");
 const d=await current(db,leagueId,input.draftId);
 if(d.revision!==input.expectedRevision)fail("draft_revision_conflict");
 if(d.status==="published")return d;
 if(d.status!=="draft")fail("draft_closed");
 const check=await inspect(db,leagueId,d);
 if(!check.ready)fail("draft_not_publishable");
 if(check.calendarRevision!==input.expectedCalendarRevision)fail("calendar_revision_conflict");
 const f=d.fields,now=timestamp(),stage=f.stage??"regular",version=f.scheduledStartAt==null?0:1,matchId=d.draftId;
 const marker="draft:"+crypto.randomUUID();
 const guard="EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)",args=[leagueId,matchId,marker];
 let writes;
 try{writes=await db.batch([
  db.prepare(`INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,scheduled_start_at,scheduled_by_tmid_number,schedule_version,schedule_commit_token,created_at,updated_at,manual_room_number)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM fixture_draft_revisions r WHERE r.league_id=? AND r.draft_id=? AND r.revision=? AND r.status='draft' AND r.revision=(SELECT MAX(x.revision) FROM fixture_draft_revisions x WHERE x.league_id=r.league_id AND x.draft_id=r.draft_id))
   AND EXISTS(SELECT 1 FROM seasons WHERE league_id=? AND season_id=? AND status IN('planned','registration','active'))
   AND COALESCE((SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=? AND season_id=?),0)=?
   AND (SELECT COUNT(*) FROM franchises WHERE league_id=? AND status='active' AND franchise_key IN(?,?))=2
   AND NOT EXISTS(SELECT 1 FROM matches WHERE league_id=? AND season_id=? AND stage=? AND round_key=? AND division=? AND ((home_team_key=? AND away_team_key=?) OR (home_team_key=? AND away_team_key=?)) AND status<>'cancelled')`).bind(leagueId,matchId,f.seasonId,stage,f.roundKey,f.division,f.homeTeamKey,f.awayTeamKey,version?"scheduled":"unscheduled",f.scheduledStartAt,version?actor:null,version,marker,now,now,f.roomNumber,leagueId,d.draftId,d.revision,leagueId,f.seasonId,leagueId,f.seasonId,check.calendarRevision,leagueId,f.homeTeamKey,f.awayTeamKey,leagueId,f.seasonId,stage,f.roundKey,f.division,f.homeTeamKey,f.awayTeamKey,f.awayTeamKey,f.homeTeamKey),
  db.prepare(`INSERT INTO fixture_draft_publications(league_id,draft_id,revision,match_id,actor_tmid_number,created_at) SELECT ?,?,?,?,?,? WHERE ${guard}`).bind(leagueId,d.draftId,d.revision,matchId,actor,now,...args),
  db.prepare(`INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) SELECT ?,?,'admin.fixture.draft.published',?,?,'activity',?,?,? WHERE ${guard}`).bind(crypto.randomUUID(),leagueId,now,actor,JSON.stringify({draftId:d.draftId,revision:d.revision,fields:f}),JSON.stringify({matchId}),now,...args),
  ...(version?[queueScheduleNotice(db,{eventId:marker,leagueId,matchId,version,kind:"override",payload:{scheduledStartAt:f.scheduledStartAt,actorTmidNumber:actor,reason:"Published reviewed manual fixture"},now,guard,args})]:[])
 ]);}catch(error){const latest=await current(db,leagueId,d.draftId);if(latest.status==="published"&&latest.revision===d.revision)return latest;throw error;}
 if(!writes[0]?.meta?.changes){const latest=await current(db,leagueId,d.draftId);if(latest.status==="published"&&latest.revision===d.revision)return latest;fail("draft_publication_conflict");}
 return current(db,leagueId,d.draftId);
}
