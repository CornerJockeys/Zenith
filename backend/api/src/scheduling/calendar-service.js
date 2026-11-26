import {normalizeCalendar} from "./season-structure.js";
import {generateFixtures} from "./generator.js";
const id=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const now=()=>Math.floor(Date.now()/1000);
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,"0")).join("");
const failure=code=>{throw Error(code);};
async function season(db,leagueId,seasonId){
 if(!id(seasonId))failure("invalid_season_id");
 const row=await db.prepare("SELECT season_id,status,starts_at,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first();
 if(!row)failure("season_not_found");return row;
}
async function current(db,leagueId,seasonId){
 const row=await db.prepare("SELECT revision,config_json,created_by_tmid_number,created_at FROM season_calendar_revisions WHERE league_id=? AND season_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId).first();
 return row?{revision:Number(row.revision),config:JSON.parse(row.config_json),createdByTmid:Number(row.created_by_tmid_number),createdAt:Number(row.created_at)}:{revision:0,config:null};
}
async function activeTeams(db,leagueId,keys){
 const {results}=await db.prepare("SELECT franchise_key FROM franchises WHERE league_id=? AND status='active' AND franchise_key IN (SELECT value FROM json_each(?))").bind(leagueId,JSON.stringify(keys)).all();
 const found=new Set((results??[]).map(r=>r.franchise_key));
 if(keys.some(k=>!found.has(k)))failure("inactive_or_unknown_calendar_team");
}
async function publication(db,leagueId,seasonId,division){
 return db.prepare("SELECT publication_id,calendar_revision,seed,plan_hash,fixture_count,created_by_tmid_number,created_at FROM season_fixture_publications WHERE league_id=? AND season_id=? AND division=?").bind(leagueId,seasonId,division).first();
}
export async function getSeasonCalendar(db,leagueId,seasonId){
 await season(db,leagueId,seasonId);
 const value=await current(db,leagueId,seasonId);
 const {results}=await db.prepare("SELECT division,publication_id,calendar_revision,seed,plan_hash,fixture_count,created_by_tmid_number,created_at FROM season_fixture_publications WHERE league_id=? AND season_id=? ORDER BY division").bind(leagueId,seasonId).all();
 return {seasonId,...value,publications:results??[]};
}
export async function saveSeasonCalendar(db,leagueId,seasonId,actorTmid,input){
 const s=await season(db,leagueId,seasonId);
 if(!["planned","registration","active"].includes(s.status))failure("season_not_editable");
 if(!Number.isSafeInteger(input?.expectedRevision)||input.expectedRevision<0||input.confirm!==true)failure("calendar_confirmation_required");
 const config=normalizeCalendar(input.config);
 if((s.starts_at!=null&&config.weeks[0].startsAt<Number(s.starts_at))||(s.ends_at!=null&&config.weeks[config.weeks.length-1].endsAt>Number(s.ends_at)))failure("calendar_outside_season");
 const previous=await current(db,leagueId,seasonId);
 if(previous.revision!==input.expectedRevision)failure("calendar_revision_conflict");
 await activeTeams(db,leagueId,[...new Set(config.divisions.flatMap(d=>d.teams.map(t=>t.key)))]);
 const revision=previous.revision+1;
 await db.prepare("INSERT INTO season_calendar_revisions(league_id,season_id,revision,config_json,created_by_tmid_number,created_at) VALUES(?,?,?,?,?,?)").bind(leagueId,seasonId,revision,JSON.stringify(config),actorTmid,now()).run();
 return {seasonId,revision,config};
}
export async function previewFixturePlan(db,leagueId,seasonId,input){
 const s=await season(db,leagueId,seasonId);
 if(!id(input?.division)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1)failure("invalid_fixture_request");
 const saved=await current(db,leagueId,seasonId);
 if(saved.revision!==input.expectedRevision)failure("calendar_revision_conflict");
 const d=saved.config.divisions.find(x=>x.key===input.division);
 if(!d)failure("division_not_found");
 await activeTeams(db,leagueId,d.teams.map(t=>t.key));
 const plan=generateFixtures(saved.config,input.division,input.seed);
 const old=await publication(db,leagueId,seasonId,input.division);
 const conflict=await db.prepare("SELECT 1 AS found FROM matches WHERE league_id=? AND season_id=? AND stage='regular' AND (division=? OR division IS NULL) LIMIT 1").bind(leagueId,seasonId,input.division).first();
 const planHash=plan.status==="ready"?await sha({leagueId,seasonId,revision:saved.revision,division:input.division,seed:input.seed,fixtures:plan.fixtures}):null;
 return {...plan,seasonId,calendarRevision:saved.revision,division:input.division,seed:input.seed,planHash,publishable:plan.status==="ready"&&!old&&!conflict&&["planned","registration","active"].includes(s.status),blockedBy:old?"already_published":conflict?"existing_regular_fixtures":!["planned","registration","active"].includes(s.status)?"season_not_editable":null};
}
async function publishedResult(db,leagueId,seasonId,division,row){
 const {results}=await db.prepare("SELECT match_id AS matchId,round_key AS roundKey,division,home_team_key AS homeTeamKey,away_team_key AS awayTeamKey,status FROM matches WHERE league_id=? AND season_id=? AND division=? AND fixture_publication_id=? ORDER BY match_id").bind(leagueId,seasonId,division,row.publication_id).all();
 return {status:"published",publicationId:row.publication_id,calendarRevision:Number(row.calendar_revision),planHash:row.plan_hash,fixtures:results??[]};
}
export async function publishFixturePlan(db,leagueId,seasonId,actorTmid,input){
 if(input?.confirm!==true||typeof input.planHash!=="string"||!/^[0-9a-f]{64}$/.test(input.planHash))failure("fixture_confirmation_required");
 if(!id(seasonId)||!id(input.division)||!Number.isSafeInteger(input.expectedRevision)||!Number.isSafeInteger(input.seed))failure("invalid_fixture_request");
 const old=await publication(db,leagueId,seasonId,input.division);
 if(old){
  if(old.plan_hash===input.planHash&&Number(old.calendar_revision)===input.expectedRevision&&Number(old.seed)===input.seed)return publishedResult(db,leagueId,seasonId,input.division,old);
  failure("already_published");
 }
 const plan=await previewFixturePlan(db,leagueId,seasonId,input);
 if(plan.status!=="ready")failure("fixture_plan_not_ready");
 if(plan.planHash!==input.planHash)failure("fixture_plan_changed");
 if(!plan.publishable)failure(plan.blockedBy??"fixture_plan_not_publishable");
 const publicationId=crypto.randomUUID(),timestamp=now();
 const statements=[db.prepare("INSERT INTO season_fixture_publications(publication_id,league_id,season_id,division,calendar_revision,seed,plan_hash,fixture_count,created_by_tmid_number,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(publicationId,leagueId,seasonId,input.division,plan.calendarRevision,input.seed,plan.planHash,plan.fixtures.length,actorTmid,timestamp)];
 // Each statement stays below D1's 100 bound parameter limit; at most 31 statements for 240 fixtures.
 for(let start=0;start<plan.fixtures.length;start+=8){
  const slice=plan.fixtures.slice(start,start+8);
  const args=slice.flatMap((f,i)=>[leagueId,publicationId+"-"+String(start+i+1).padStart(3,"0"),seasonId,f.roundKey,f.division,f.homeTeamKey,f.awayTeamKey,timestamp,timestamp,publicationId]);
  statements.push(db.prepare("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,created_at,updated_at,fixture_publication_id) VALUES "+slice.map(()=>"(?,?,?,'regular',?,?,?,?,'unscheduled',?,?,?)").join(",")).bind(...args));
 }
 try{await db.batch(statements);}catch(error){
  const concurrent=await publication(db,leagueId,seasonId,input.division);
  if(concurrent?.plan_hash===input.planHash&&Number(concurrent.calendar_revision)===input.expectedRevision&&Number(concurrent.seed)===input.seed)return publishedResult(db,leagueId,seasonId,input.division,concurrent);
  if(concurrent)failure("already_published");
  throw error;
 }
 const committed=await publication(db,leagueId,seasonId,input.division);
 if(!committed||committed.publication_id!==publicationId)failure("fixture_publication_not_confirmed");
 return publishedResult(db,leagueId,seasonId,input.division,committed);
}

/** Legacy seasons without a calendar retain the existing manual fixture flow. */
export async function validateManualRegularFixture(db,leagueId,{seasonId,roundKey,division,homeTeamKey,awayTeamKey}){
 const saved=await current(db,leagueId,seasonId);
 if(!saved.config)return;
 const week=saved.config.weeks.find(w=>w.key===roundKey&&w.kind==="regular");
 const d=saved.config.divisions.find(x=>x.key===division);
 if(!week||!d)failure("manual_fixture_outside_calendar");
 const q=d.weeklyQuotas[roundKey];
 for(const key of [homeTeamKey,awayTeamKey]){
  if(!d.teams.some(t=>t.key===key)||(Object.hasOwn(q.overrides,key)?q.overrides[key]:q.default)===0)failure("manual_fixture_team_not_competing");
 }
 if(await publication(db,leagueId,seasonId,division))failure("published_fixture_scope");
}
