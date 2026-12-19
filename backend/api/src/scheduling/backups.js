import {getSeasonCalendar,previewFixturePlan} from "./calendar-service.js";
const fail=code=>{throw Error(code);};
const id=x=>typeof x==="string"&&/^[A-Za-z0-9-]{1,100}$/.test(x);
function metadata(r){return {backupId:r.backup_id,seasonId:r.season_id,calendarRevision:Number(r.calendar_revision),division:r.division,seed:Number(r.seed),planHash:r.plan_hash,label:r.label,createdByTmid:Number(r.created_by_tmid_number),createdAt:Number(r.created_at)};}
async function get(db,leagueId,seasonId,backupId){
 if(!id(backupId))fail("invalid_backup_id");
 const row=await db.prepare("SELECT * FROM season_fixture_backups WHERE league_id=? AND season_id=? AND backup_id=?").bind(leagueId,seasonId,backupId).first();
 if(!row)fail("fixture_backup_not_found");return row;
}
export async function listFixtureBackups(db,leagueId,seasonId){
 const calendar=await getSeasonCalendar(db,leagueId,seasonId);
 const {results}=await db.prepare("SELECT backup_id,season_id,calendar_revision,division,seed,plan_hash,label,created_by_tmid_number,created_at FROM season_fixture_backups WHERE league_id=? AND season_id=? ORDER BY created_at DESC,backup_id LIMIT 100").bind(leagueId,seasonId).all();
 return {seasonId,calendarRevision:calendar.revision,backups:(results??[]).map(metadata)};
}
export async function saveFixtureBackup(db,leagueId,seasonId,actor,input){
 const label=typeof input?.label==="string"?input.label.trim():"";
 if(!label||label.length>100||typeof input.planHash!=="string"||!/^[0-9a-f]{64}$/.test(input.planHash))fail("invalid_backup_request");
 const p=await previewFixturePlan(db,leagueId,seasonId,input);
 if(p.status!=="ready"||p.planHash!==input.planHash)fail("fixture_plan_changed");
 const same=()=>db.prepare("SELECT * FROM season_fixture_backups WHERE league_id=? AND season_id=? AND division=? AND calendar_revision=? AND seed=? AND plan_hash=?").bind(leagueId,seasonId,p.division,p.calendarRevision,p.seed,p.planHash).first();
 const existing=await same();if(existing)return metadata(existing);
 const backupId=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
 try{
 await db.prepare("INSERT INTO season_fixture_backups(backup_id,league_id,season_id,calendar_revision,division,seed,plan_hash,label,plan_json,created_by_tmid_number,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(backupId,leagueId,seasonId,p.calendarRevision,p.division,p.seed,p.planHash,label,JSON.stringify({fixtures:p.fixtures,diagnostics:p.diagnostics,nodes:p.nodes}),actor,now).run();
 }catch(error){const raced=await same();if(raced)return metadata(raced);throw error;}
 return metadata(await get(db,leagueId,seasonId,backupId));
}
export async function loadFixtureBackup(db,leagueId,seasonId,backupId){
 const row=await get(db,leagueId,seasonId,backupId),info=metadata(row),stored=JSON.parse(row.plan_json);
 const calendar=await getSeasonCalendar(db,leagueId,seasonId);
 const result={...info,...stored,status:"ready",publishable:false,blockedBy:"calendar_revision_conflict"};
 if(calendar.revision!==info.calendarRevision)return result;
 try{
 const fresh=await previewFixturePlan(db,leagueId,seasonId,{division:info.division,seed:info.seed,expectedRevision:info.calendarRevision});
 if(fresh.planHash===info.planHash&&JSON.stringify(fresh.fixtures)===JSON.stringify(stored.fixtures))return {...result,publishable:fresh.publishable,blockedBy:fresh.blockedBy};
 return {...result,blockedBy:"fixture_plan_changed"};
 }catch(error){return {...result,blockedBy:error.message==="inactive_or_unknown_calendar_team"?error.message:"fixture_backup_revalidation_failed"};}
}
export async function compareFixtureBackups(db,leagueId,seasonId,input){
 if(input?.leftId===input?.rightId)fail("invalid_backup_comparison");
 const [left,right]=await Promise.all([loadFixtureBackup(db,leagueId,seasonId,input?.leftId),loadFixtureBackup(db,leagueId,seasonId,input?.rightId)]);
 if(left.division!==right.division)fail("invalid_backup_comparison");
 const key=f=>JSON.stringify([f.roundKey,f.homeTeamKey,f.awayTeamKey]);
 const l=new Set(left.fixtures.map(key)),r=new Set(right.fixtures.map(key));
 return {left:{...left,fixtures:undefined},right:{...right,fixtures:undefined},unchanged:left.fixtures.filter(f=>r.has(key(f))).length,onlyLeft:left.fixtures.filter(f=>!r.has(key(f))),onlyRight:right.fixtures.filter(f=>!l.has(key(f)))};
}
