import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createScheduleProposal,
  respondToScheduleProposal,
  listMatchesForActor,
  forceScheduleMatch,
  postponeScheduledMatch,
} from '../backend/api/src/match-scheduling.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql', '0005_franchise_discord_sync.sql', '0006_match_intake.sql','0021_season_calendar.sql','0022_schedule_action_tokens.sql','0023_schedule_vote_authority.sql','0024_schedule_postponements.sql','0025_schedule_notification_outbox.sql','0116_division_captain_assignments.sql','0118_match_team_availability.sql','0119_availability_notice_outbox.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createD1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          assert(values.length<=100,"D1 statement exceeds binding limit");
          return {
            async run() {
              const result = db.prepare(sql).run(...values);
              return { success: true, meta: { changes: Number(result.changes ?? 0) } };
            },
            async first() {
              return db.prepare(sql).get(...values) ?? null;
            },
            async all() {
              return { results: db.prepare(sql).all(...values) };
            },
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try { const results = []; for (const statement of statements) results.push(await statement.run()); db.exec("COMMIT"); return results; } catch(error) { db.exec("ROLLBACK"); throw error; }
    },
  };
}

const now = Math.floor(Date.now() / 1000);
const insertPlayer = sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
);

for (const item of [
  {
    tmid: 10,
    discord: '100000000000000010',
    name: 'HomeGM',
    account: '10101010-1010-4010-8010-101010101010',
  },
  {
    tmid: 11,
    discord: '100000000000000011',
    name: 'AwayGM',
    account: '11111111-1111-4111-8111-111111111112',
  },
]) {
  insertPlayer.run(
    'Zenith',
    item.tmid,
    item.discord,
    item.name,
    item.name,
    `https://trackmania.io/#/player/${item.account}`,
    item.account,
    item.discord,
    now,
    now,
  );
}

sqlite.prepare(
  `INSERT INTO seasons (
    league_id, season_id, name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES ('Zenith', 'beta', 'Beta Season', 'active', 10, ?, ?)`,
).run(now, now);

for (const [key, name, creator] of [
  ['home', 'Home Team', 10],
  ['away', 'Away Team', 11],
]) {
  sqlite.prepare(
    `INSERT INTO franchises (
      league_id, franchise_key, display_name, status,
      created_by_tmid_number, created_at, updated_at
    ) VALUES ('Zenith', ?, ?, 'active', ?, ?, ?)`,
  ).run(key, name, creator, now, now);
}

for (const [id, tmid, team] of [
  ['home-gm', 10, 'home'],
  ['away-gm', 11, 'away'],
]) {
  sqlite.prepare(
    `INSERT INTO franchise_staff_assignments (
      assignment_id, league_id, tmid_number, franchise_key, position,
      is_temporary, starts_at, status, granted_by_tmid_number,
      created_at, updated_at
    ) VALUES (?, 'Zenith', ?, ?, 'gm', 0, ?, 'active', ?, ?, ?)`,
  ).run(id, tmid, team, now - 60, tmid, now, now);
}

sqlite.prepare(
  `INSERT INTO matches (
    league_id, match_id, season_id, stage, round_key, division,
    home_team_key, away_team_key, status, created_at, updated_at
  ) VALUES (
    'Zenith', 'match-1', 'beta', 'regular', 'week-1', '2v2',
    'home', 'away', 'unscheduled', ?, ?
  )`,
).run(now, now);

const db = createD1Adapter(sqlite);
const env = { OPS_CONTROL_DB: db };
const proposedStartAt = now + 7200;

// Captain authority is deliberately scoped to the fixture's season and tier.
for (const n of [12,13,14,15]) {
  const discord = '1000000000000000' + n;
  const account = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa' + n;
  insertPlayer.run('Zenith',n,discord,'Player'+n,'Player'+n,'https://trackmania.io/#/player/'+account,account,discord,now,now);
}
const captainInsert=sqlite.prepare(`INSERT INTO franchise_staff_assignments
(assignment_id,league_id,tmid_number,franchise_key,position,is_temporary,starts_at,status,granted_by_tmid_number,created_at,updated_at,captain_season_id,captain_division)
VALUES (?,'Zenith',?,'home',?,0,?,'active',10,?,?,?,?)`);
const addCaptain=(id,n,position,season,tier)=>captainInsert.run(id,n,position,now-60,now,now,season,tier);
addCaptain('captain-2v2',12,'captain','beta','2v2');
addCaptain('captain-other',13,'captain','beta','3v3');
addCaptain('captain-legacy',14,'captain',null,null);
addCaptain('home-agm',15,'agm',null,null);
let duplicateRejected=false;
try { addCaptain('duplicate-tier',13,'captain','beta','2v2'); } catch { duplicateRejected=true; }
assert(duplicateRejected,'duplicate active captain per tier accepted');
const {getSchedulingAccess,canActForFranchise}=await import('../backend/api/src/franchise-access.js');
const captainAccess=await getSchedulingAccess(db,'Zenith','100000000000000012');
assert(canActForFranchise(captainAccess,'home',{season_id:'beta',division:'2v2'}),'matching captain denied');
assert(!canActForFranchise(captainAccess,'home',{season_id:'other',division:'2v2'}),'wrong season accepted');
assert(!canActForFranchise(captainAccess,'away',{season_id:'beta',division:'2v2'}),'wrong franchise accepted');
const captainRequest=()=>new Request('https://zenith.test/proposal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({proposedStartAt})});
for (const n of [13,14,15]) {
  const denied=await createScheduleProposal(captainRequest(),env,db,'Zenith','1000000000000000'+n,'match-1');
  assert(denied.status===403,'wrong-tier, legacy captain or AGM may propose: '+n+' status '+denied.status);
}
console.log('- per-season/tier captain authority and uniqueness: verified');


const proposalResponse = await createScheduleProposal(
  new Request('https://zenith.test/proposal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposedStartAt }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000010',
  'match-1',
);
assert(proposalResponse.status === 201, 'schedule proposal creation failed');
const proposalBody = await proposalResponse.json();
const proposalId = proposalBody.proposal?.proposalId;
assert(proposalId, 'schedule proposal id missing');
assert(
  proposalBody.proposal?.proposedByTmidNumber === 10,
  'proposal actor was not attributed to TM10',
);

for (const n of [13,14,15]) {
  const denied=await respondToScheduleProposal(new Request('https://zenith.test/respond',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({response:'accepted'})}),env,db,'Zenith','1000000000000000'+n,proposalId);
  assert(denied.status===403,'wrong-tier, legacy captain or AGM may vote: '+n+' status '+denied.status);
}

const homeAccept = await respondToScheduleProposal(
  new Request('https://zenith.test/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ response: 'accepted' }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000012',
  proposalId,
);
assert(homeAccept.ok, 'home acceptance failed');
const homeBody = await homeAccept.json();
assert(homeBody.committed === false, 'single-team acceptance committed the match');

const awayAccept = await respondToScheduleProposal(
  new Request('https://zenith.test/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ response: 'accepted' }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000011',
  proposalId,
);
assert(awayAccept.ok, 'away acceptance failed');
const awayBody = await awayAccept.json();
assert(awayBody.committed === true, 'two-team acceptance did not commit the match');

const match = sqlite.prepare(
  `SELECT status, scheduled_start_at, schedule_version
   FROM matches
   WHERE match_id = 'match-1'`,
).get();

assert(match?.status === 'scheduled', 'match was not marked scheduled');
assert(
  match?.scheduled_start_at === proposedStartAt,
  'official match time differs from accepted proposal',
);
assert(match?.schedule_version === 1, 'schedule version was not advanced');

const acknowledgements = sqlite.prepare(
  `SELECT team_key, tmid_number, response
   FROM match_schedule_acknowledgements
   WHERE proposal_id = ?
   ORDER BY team_key`,
).all(proposalId);

assert(acknowledgements.length === 2, 'both franchise acknowledgements were not stored');
assert(
  acknowledgements.some((row) =>
    row.team_key === 'home' &&
    row.tmid_number === 12 &&
    row.response === 'accepted'
  ),
  'home acknowledgement lost canonical TMID',
);
assert(
  acknowledgements.some((row) =>
    row.team_key === 'away' &&
    row.tmid_number === 11 &&
    row.response === 'accepted'
  ),
  'away acknowledgement lost canonical TMID',
);

console.log('Match scheduling contract checks passed.');
console.log('- TMID-backed proposal actor: verified');
console.log('- one acceptance does not commit: verified');
console.log('- two franchise acceptances commit: verified');
console.log('- official UTC timestamp and schedule version: verified');

const addMatch=sqlite.prepare("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,created_at,updated_at) VALUES('Zenith',?,'beta','regular','week-2','2v2','home','away','proposal_open',?,?)");
const addProposal=sqlite.prepare("INSERT INTO match_schedule_proposals(proposal_id,league_id,match_id,proposed_start_at,proposed_by_tmid_number,proposer_team_key,base_schedule_version,status,created_at) VALUES(?,'Zenith',?,?,10,'home',0,'open',?)");
const addAck=sqlite.prepare("INSERT INTO match_schedule_acknowledgements(league_id,proposal_id,team_key,tmid_number,response,responded_at) VALUES('Zenith',?,'home',10,'accepted',?)");
for(let i=0;i<105;i++){
 const matchId="bulk-match-"+i,id="bulk-proposal-"+i;
 addMatch.run(matchId,now,now);addProposal.run(id,matchId,proposedStartAt,now);addAck.run(id,now);
}
const listed=await (await listMatchesForActor(db,"Zenith","100000000000000010",new URL("https://zenith.test/matches?season=beta"))).json();
assert(listed.matches.length===106,"large schedule dropped fixtures");
assert(listed.matches.every(m=>m.originalCompetitiveWeek===m.roundKey&&m.proposals.length===1&&m.proposals[0].acknowledgements.length>=1),"large schedule lost week/proposal/ack data");
console.log("- large schedule read respects D1 bind limit: verified");

const post=body=>new Request("https://zenith.test/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const home="100000000000000010",away="100000000000000011";
const propose=async (id,t=proposedStartAt)=>{const p=await createScheduleProposal(post({proposedStartAt:t}),env,db,"Zenith",home,id);assert(p.status===201,"proposal failed "+p.status);return (await p.json()).proposal.proposalId;};
const respond=(id,actor,teamKey,response="accepted")=>respondToScheduleProposal(post({response,teamKey}),env,db,"Zenith",actor,id);
const state=id=>sqlite.prepare("SELECT status,schedule_version,scheduled_start_at FROM matches WHERE match_id=?").get(id);
const pstate=id=>sqlite.prepare("SELECT status FROM match_schedule_proposals WHERE proposal_id=?").get(id).status;
addMatch.run("negotiation-1",now,now);
const p1=await propose("negotiation-1"),p2=await propose("negotiation-1",proposedStartAt+600);
assert((await respond(p1,home,"away")).status===403,"home impersonated away");
assert((await respond(p1,home,"home","rejected")).ok,"rejection failed");
assert(pstate(p1)==="rejected"&&pstate(p2)==="open"&&state("negotiation-1").status==="proposal_open","rejection lost alternative proposal");
assert((await respond(p2,home,"home")).ok,"home response failed");
assert((await respond(p2,away,"away")).ok,"away response failed");
assert(state("negotiation-1").schedule_version===1&&pstate(p2)==="accepted","accepted alternative not committed");
assert((await respond(p1,away,"away")).status===409,"resolved proposal accepted");
addMatch.run("negotiation-2",now,now);
const expired=await propose("negotiation-2");
sqlite.prepare("UPDATE match_schedule_proposals SET proposed_start_at=? WHERE proposal_id=?").run(now-1,expired);
assert((await respond(expired,away,"away")).status===409,"expired proposal accepted");
const stale=await propose("negotiation-2");
sqlite.prepare("UPDATE matches SET schedule_version=1 WHERE match_id='negotiation-2'").run();
assert((await respond(stale,away,"away")).status===409,"stale proposal accepted");
const pending=await propose("negotiation-2");
sqlite.prepare("INSERT INTO league_admins(league_id,tmid_number,status,granted_by_tmid_number,reason,granted_at,updated_at) VALUES('Zenith',10,'active',10,'fixture',?,?)").run(now,now);
assert((await respond(pending,home,"away")).ok,"admin assistance rejected");
assert((await respond(pending,home,"home")).status===409,"single admin supplied both votes");
const force=(body)=>forceScheduleMatch(post(body),env,db,"Zenith",home,"negotiation-2");
assert((await force({scheduledStartAt:proposedStartAt,reason:"test",expectedScheduleVersion:1})).status===400,"override without confirmation allowed");
assert((await force({scheduledStartAt:proposedStartAt,reason:"test",expectedScheduleVersion:0,confirm:true})).status===409,"stale override allowed");
assert((await force({scheduledStartAt:proposedStartAt,reason:"test",expectedScheduleVersion:1,confirm:true})).ok,"confirmed override failed");
assert(pstate(pending)==="superseded"&&state("negotiation-2").schedule_version===2,"override lost version/supersession");
sqlite.prepare("UPDATE matches SET status='played' WHERE match_id='negotiation-2'").run();
assert((await force({scheduledStartAt:proposedStartAt,reason:"test",expectedScheduleVersion:2,confirm:true})).status===409,"played match overwritten");
console.log("- independent team authority, rejection, stale/expired proposals and guarded overrides: verified");

addMatch.run("admin-negotiation",now,now);
const adminProposal=await propose("admin-negotiation");
sqlite.prepare("INSERT INTO league_admins(league_id,tmid_number,status,granted_by_tmid_number,reason,granted_at,updated_at) VALUES('Zenith',11,'active',10,'fixture',?,?)").run(now,now);
sqlite.prepare("UPDATE franchise_staff_assignments SET status='ended',ends_at=? WHERE league_id='Zenith'").run(now);
assert((await respond(adminProposal,home,"home")).ok,"first independent admin vote failed");
assert((await respond(adminProposal,home,"away")).status===409,"same admin voted twice");
assert((await respond(adminProposal,away,"away")).ok,"second independent admin vote failed");
assert(pstate(adminProposal)==="accepted","two independent admins did not commit");
const authorities=sqlite.prepare("SELECT authority,tmid_number FROM match_schedule_acknowledgements WHERE proposal_id=? ORDER BY tmid_number").all(adminProposal);
assert(authorities.length===2&&authorities.every(a=>a.authority==="administrator")&&authorities[0].tmid_number!==authorities[1].tmid_number,"admin assistance not attributed");
const votesAudit=sqlite.prepare("SELECT actor_tmid_number,request_json FROM ops_audit_events WHERE event_type='match.schedule.responded' AND json_extract(request_json,'$.proposalId')=? ORDER BY actor_tmid_number").all(adminProposal);
assert(votesAudit.length===2&&votesAudit.every(a=>JSON.parse(a.request_json).authority==="administrator"),"admin vote audit missing or duplicate actor request recorded");
console.log("- two distinct admins can accept on opposing sides: verified");

const day=offset=>new Date((now+offset*86400)*1000).toISOString().slice(0,10);
const {saveSeasonCalendar}=await import("../backend/api/src/scheduling/calendar-service.js");
const {easternMidnight}=await import("../backend/api/src/scheduling/season-structure.js");
await saveSeasonCalendar(db,"Zenith","beta",10,{expectedRevision:0,confirm:true,config:{weeks:[{key:"week-2",kind:"regular",startDate:day(2),endDate:day(9),deadlineDate:day(4)}],divisions:[{key:"2v2",teams:[{key:"home",conference:"test"},{key:"away",conference:"test"}],weeklyQuotas:{"week-2":{default:1}},constraints:{sameConference:{min:1,max:1},crossConference:{min:0,max:0},crossConferenceGames:{min:0,max:0},maxByeWeeks:0,minUniqueOpponents:1}}]}});
addMatch.run("postpone-1",now,now);
const originalStart=easternMidnight(day(3))+3600;
const outside=easternMidnight(day(10))+3600;
assert((await createScheduleProposal(post({proposedStartAt:outside}),env,db,"Zenith",home,"postpone-1")).status===409,"outside-window proposal allowed");
const before=await propose("postpone-1",originalStart);
await respond(before,home,"home");await respond(before,away,"away");
assert(state("postpone-1").scheduled_start_at===originalStart,"within-window proposal not accepted");
const postponed=body=>postponeScheduledMatch(post(body),env,db,"Zenith",home,"postpone-1");
const extension={startDate:day(9),endDate:day(16),deadlineDate:day(11),reason:"synthetic extension",expectedScheduleVersion:1,confirm:true};
assert((await postponed({...extension,expectedScheduleVersion:0})).status===409,"stale postponement accepted");
assert((await postponed({...extension,confirm:false})).status===400,"unconfirmed postponement accepted");
const result=await postponed(extension);assert(result.ok,"postponement failed "+result.status);
const body=await result.json();
assert(body.match.originalCompetitiveWeek==="week-2"&&body.match.scheduleVersion===2&&body.match.scheduledStartAt===null&&body.schedulingWindow.postponed,"postponement changed week or retained obsolete time");
const recorded=sqlite.prepare("SELECT previous_start_at,actor_tmid_number,reason FROM match_schedule_postponements WHERE match_id='postpone-1'").get();
assert(recorded.previous_start_at===originalStart&&recorded.actor_tmid_number===10&&recorded.reason===extension.reason,"postponement history missing");
assert((await createScheduleProposal(post({proposedStartAt:originalStart}),env,db,"Zenith",home,"postpone-1")).status===409,"old window still permitted");
const after=await propose("postpone-1",outside);
await respond(after,home,"home");await respond(after,away,"away");
assert(state("postpone-1").scheduled_start_at===outside&&state("postpone-1").schedule_version===3,"postponed match not rescheduled");
assert(sqlite.prepare("SELECT round_key FROM matches WHERE match_id='postpone-1'").get().round_key==="week-2","reschedule changed competitive week");
const {schedulingWindow}=await import("../backend/api/src/scheduling/windows.js");
assert(schedulingWindow({stage:"regular",round_key:"week-2",status:"unscheduled"}, {weeks:[{key:"week-2",kind:"regular",startsAt:1,endsAt:100,deadlineAt:40}]},null,40).state==="overdue","deadline boundary not detected");
console.log("- effective calendar windows, deadline status and immutable postponement history: verified");

const {expireScheduleProposals}=await import("../backend/api/src/scheduling/maintenance.js");
const {deliverScheduleNotices,queueOverdueSchedules}=await import("../backend/api/src/scheduling/notification-outbox.js");
addMatch.run("expiry-only",now,now);
const exp=await propose("expiry-only",originalStart);
sqlite.prepare("UPDATE match_schedule_proposals SET proposed_start_at=? WHERE proposal_id=?").run(now-10,exp);
const swept=await expireScheduleProposals(db,"Zenith",now);
assert(swept.expired>=1&&pstate(exp)==="superseded"&&state("expiry-only").status==="unscheduled","expired proposal not retired");
const queue=sqlite.prepare("SELECT event_id,state,attempts,kind FROM schedule_notification_outbox WHERE match_id='postpone-1' AND kind='committed' ORDER BY schedule_version").all();
assert(queue.length===2&&queue.every(r=>r.state==="pending"),"schedule commit notice not durable");
sqlite.prepare("UPDATE schedule_notification_outbox SET state='skipped' WHERE match_id<>'postpone-1'").run();
const delivered=[];
const send=async(kind,payload)=>{delivered.push({kind,payload});return {posted:false};};
const deliveryNow=Math.floor(Date.now()/1000)+10;
const retry=await deliverScheduleNotices(env,db,"Zenith",{now:deliveryNow,send});
assert(retry.retried===1&&retry.skipped>=1&&delivered.length===1&&delivered[0].kind==="committed","stale notice not suppressed or failed delivery not retained");
assert(delivered[0].payload.administratorAssisted&&delivered[0].payload.acceptedByTmidNumbers.length===2,"committed notice missing admin actors");
assert((await deliverScheduleNotices(env,db,"Zenith",{now:deliveryNow,send})).retried===0,"retry ignored due timestamp");
const success=await deliverScheduleNotices(env,db,"Zenith",{now:deliveryNow+60,send:async()=>({posted:true})});
assert(success.sent===1,"due retry not delivered");
assert((await deliverScheduleNotices(env,db,"Zenith",{now:deliveryNow+600,send})).sent===0,"sent notice delivered again");
const overdue=await queueOverdueSchedules(db,"Zenith",easternMidnight(day(5)));
assert(overdue.queued>0,"overdue notices not generated");
const firstOverdue=sqlite.prepare("SELECT COUNT(*) n FROM schedule_notification_outbox WHERE kind='overdue'").get().n;
for(let i=0;i<10;i++)if((await queueOverdueSchedules(db,"Zenith",easternMidnight(day(5)))).queued===0)break;
assert((await queueOverdueSchedules(db,"Zenith",easternMidnight(day(5)))).queued===0,"overdue notices repeatedly enqueued");
assert(sqlite.prepare("SELECT COUNT(DISTINCT event_id) n FROM schedule_notification_outbox WHERE kind='overdue'").get().n>=firstOverdue,"overdue identities not retained");
const sandboxDelivery=await deliverScheduleNotices({...env,ZENITH_COMPETITION_ENVIRONMENT:"testing"},db,"Zenith",{now:now+1000000,send:async()=>{throw Error("sandbox delivery must not run");}});
assert(sandboxDelivery.sent===0&&sandboxDelivery.retried===0,"sandbox attempted notification delivery");
console.log("- stale notice suppression, persistent retry and bounded overdue notices: verified");


// The gated overlap flow reuses the existing proposal and acknowledgement engine.
const {handleFixtureAvailability}=await import("../backend/api/src/scheduling/team-availability.js");
const betaEnv={...env,ZENITH_AVAILABILITY_ENABLED:"true"};
const cap="100000000000000012",wrongCap="100000000000000013";
addCaptain("new-home-captain",12,"captain","beta","2v2");
addCaptain("new-wrong-tier",13,"captain","beta","3v3");
sqlite.prepare(`INSERT INTO franchise_staff_assignments(assignment_id,league_id,tmid_number,franchise_key,position,is_temporary,starts_at,status,granted_by_tmid_number,created_at,updated_at)
 VALUES('new-away-gm','Zenith',11,'away','gm',0,?,'active',10,?,?)`).run(now-60,now,now);
addMatch.run("availability-consensus",now,now);
const start=originalStart,slot=t=>({startAt:t,state:1});
const teamCall=async(actor,team,body)=>{
 const url=new URL("https://zenith.test/api/activity/availability/fixtures/availability-consensus?teamKey="+team);
 const request=new Request(url,{method:body?"PUT":"GET",...(body?{body:JSON.stringify(body)}:{})});
 const result=await handleFixtureAvailability(request,url,db,"Zenith",actor,"availability-consensus");
 return {status:result.status,body:await result.json()};
};
const submission=(slots,expectedRevision)=>({slots,expectedRevision,scheduleVersion:0,calendarRevision:1,confirm:true});
assert((await teamCall(wrongCap,"home")).status===403,"wrong captain read fixture");
assert((await teamCall(cap,"away",submission([],0))).status===403,"captain wrote opposing availability");
assert((await teamCall(cap,"home",submission([slot(start),slot(start+1800)],0))).status===200,"home submission failed");
assert((await teamCall(cap,"home")).body.overlap.state==="awaiting_submissions","missing opponent not distinguished");
assert((await teamCall(away,"away",submission([],0))).body.overlap.state==="no_overlap","empty submission not distinguished");
const overlap=await teamCall(away,"away",submission([slot(start),slot(start+1800)],1));
assert(overlap.status===200&&overlap.body.overlap.starts.length===1&&overlap.body.overlap.starts[0]===start,"60 minute overlap incorrect");
assert(!Object.hasOwn(overlap.body,"home")&&!Object.hasOwn(overlap.body,"away"),"other team slots leaked");
assert((await teamCall(away,"away",submission([],1))).status===409,"stale submission overwrote current");
const refs={calendarRevision:1,scheduleVersion:0,homeRevision:1,awayRevision:2};
const offer=async(availability,proposedStartAt=start)=>createScheduleProposal(post({proposedStartAt,availability,proposerTeamKey:"home"}),betaEnv,db,"Zenith",cap,"availability-consensus");
assert((await offer(undefined)).status===409,"unlinked proposal allowed");
assert((await offer(refs,start+1800)).status===409,"incomplete hour proposed");
const created=await offer(refs);assert(created.status===201,"linked proposal failed "+created.status);
const linkedId=(await created.json()).proposal.proposalId;
assert((await offer(refs)).status===409,"duplicate active proposal created");
const vote=(id,actor,team)=>respondToScheduleProposal(post({response:"accepted",teamKey:team}),betaEnv,db,"Zenith",actor,id);
assert((await vote(linkedId,wrongCap,"home")).status===403,"wrong tier voted");
const firstVote=await vote(linkedId,cap,"home");assert(firstVote.ok&&!(await firstVote.json()).committed,"one team scheduled match");
assert((await teamCall(away,"away",submission([slot(start),slot(start+1800),slot(start+3600)],2))).status===200,"opponent update failed");
assert((await vote(linkedId,away,"away")).status===409,"stale overlap proposal accepted");
const fresh=await offer({...refs,awayRevision:3});assert(fresh.status===201,"fresh proposal failed");
const freshId=(await fresh.json()).proposal.proposalId;
assert((await vote(freshId,cap,"home")).ok,"captain acceptance failed");
sqlite.prepare("UPDATE franchise_staff_assignments SET status='ended',ends_at=? WHERE assignment_id='new-home-captain'").run(now);
const secondVote=await vote(freshId,away,"away");assert(secondVote.ok&&!(await secondVote.json()).committed,"revoked captain vote counted");
sqlite.prepare(`INSERT INTO franchise_staff_assignments(assignment_id,league_id,tmid_number,franchise_key,position,is_temporary,starts_at,status,granted_by_tmid_number,created_at,updated_at)
 VALUES('new-home-gm','Zenith',10,'home','gm',0,?,'active',10,?,?)`).run(now-60,now,now);
const locked=await vote(freshId,home,"home");assert(locked.ok&&(await locked.json()).committed,"current two team representatives did not commit");
assert(state("availability-consensus").scheduled_start_at===start&&state("availability-consensus").schedule_version===1,"wrong schedule committed");
console.log("- team availability overlap, stale revisions, deduplication, two current authorized representatives: verified");


// Discord shares the same exact fixture and current authority constraints.
const {queueAvailabilityNotices,notifyAvailability,ensureNegotiationThread,overlapComponents}=await import("../backend/api/src/scheduling/availability-notices.js");
const {executeSchedulingComponent}=await import("../backend/api/src/discord-scheduling-controls.js");
const {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID}=await import("../backend/api/src/discord-platform.js");
const discordEnv={...betaEnv,ZENITH_AVAILABILITY_DISCORD_ENABLED:"true"};
addMatch.run("discord-availability",now,now);
const discordTeam=async(actor,team,body)=>{
 const url=new URL("https://zenith.test/api/activity/availability/fixtures/discord-availability?teamKey="+team);
 return handleFixtureAvailability(new Request(url,{method:"PUT",body:JSON.stringify(body)}),url,db,"Zenith",actor,"discord-availability");
};
assert((await discordTeam(home,"home",submission([slot(start),slot(start+1800)],0))).ok,"discord home availability failed");
assert((await discordTeam(away,"away",submission([slot(start),slot(start+1800)],0))).ok,"discord away availability failed");
assert((await queueAvailabilityNotices(betaEnv,db,"Zenith",now)).queued===0,"disabled Discord emitted availability");
assert((await queueAvailabilityNotices({...discordEnv,ZENITH_COMPETITION_ENVIRONMENT:"testing"},db,"Zenith",now)).queued===0,"testing availability emitted notices");
await queueAvailabilityNotices(discordEnv,db,"Zenith",now);
const notice=sqlite.prepare("SELECT * FROM schedule_notification_outbox WHERE match_id='discord-availability' AND kind='availability'").get();
assert(notice,"overlap notice not queued");
await queueAvailabilityNotices(discordEnv,db,"Zenith",now);
assert(sqlite.prepare("SELECT COUNT(*) n FROM schedule_notification_outbox WHERE match_id='discord-availability' AND kind='availability'").get().n===1,"overlap notice duplicated");
const noticePayload=JSON.parse(notice.payload_json),messages=[];
const sent=await notifyAvailability({...discordEnv,OPERATIONAL_DELIVERY_KEY:notice.event_id},db,"Zenith",noticePayload,{now,deliver:async(...args)=>{messages.push(args);return {posted:true};}});
assert(sent.posted&&messages[0][6].components[0].components[0].options[0].value===String(start),"overlap menu missing");
assert(messages[0][6].mentionUsers.includes(home)&&messages[0][6].mentionUsers.includes(away),"team reps not mentioned");
assert(overlapComponents(noticePayload.actionId,Array.from({length:30},(_,i)=>start+1800*i))[0].components[0].options.length===25,"Discord select limit exceeded");
sqlite.prepare("UPDATE schedule_notification_outbox SET state='sent' WHERE event_id=?").run(notice.event_id);
const interaction=(user,custom_id,values)=>({type:3,application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,member:{user:{id:user}},data:{custom_id,component_type:values?3:2,...(values?{values}:{})}});
const selectId="zenith-av-slot:"+noticePayload.actionId;
const noAuth=await executeSchedulingComponent(interaction(wrongCap,selectId,[String(start)]),discordEnv,db,"Zenith",now);
assert(!noAuth.components.length,"wrong tier got controls");
const wrongGuild=await executeSchedulingComponent({...interaction(home,selectId,[String(start)]),guild_id:"100000000000000099"},discordEnv,db,"Zenith",now);
assert(!wrongGuild.components.length,"wrong guild got controls");
const selection=await executeSchedulingComponent(interaction(home,selectId,[String(start)]),discordEnv,db,"Zenith",now);
assert(selection.components.length===1,"authorized selection missing proposal controls");
const acceptId=selection.components[0].components[0].custom_id;
const reused=await executeSchedulingComponent(interaction(away,selectId,[String(start)]),discordEnv,db,"Zenith",now);
assert(reused.components[0].components[0].custom_id===acceptId,"opponent selection created a duplicate proposal");
assert(state("discord-availability").scheduled_start_at===null,"selection scheduled match");
await executeSchedulingComponent(interaction(home,acceptId),discordEnv,db,"Zenith",now);
assert(state("discord-availability").scheduled_start_at===null,"one Discord vote scheduled match");
await executeSchedulingComponent(interaction(away,acceptId),discordEnv,db,"Zenith",now);
assert(state("discord-availability").scheduled_start_at===start,"two Discord approvals did not schedule match");
const old=await notifyAvailability({...discordEnv,OPERATIONAL_DELIVERY_KEY:notice.event_id},db,"Zenith",noticePayload,{now,deliver:async()=>{throw Error("stale notice delivered");}});
assert(old.skipped,"stale notice not suppressed");
const messageId="100000000000000099",channelId="100000000000000098",routeScope="verified",delivery={messageId,channelId,routeScope};
const threadBody={id:messageId,parent_id:channelId,guild_id:LEAGUE_GUILD_ID,type:11};
let createdThread=false,posts=0;
const threadOptions={resolve:async()=>({state:"ready",channelId,scope:routeScope}),read:async()=>({state:"candidate",channelId,scope:routeScope}),fetcher:async(url,opts)=>{
 if(opts.method==="POST"){posts++;createdThread=true;return Response.json(threadBody);}
 return createdThread?Response.json(threadBody):new Response(null,{status:404});
}};
assert((await ensureNegotiationThread(discordEnv,db,"Zenith",delivery,{home_name:"Home",away_name:"Away"},threadOptions)).posted,"thread creation failed");
assert((await ensureNegotiationThread(discordEnv,db,"Zenith",delivery,{home_name:"Home",away_name:"Away"},threadOptions)).posted&&posts===1,"thread retry duplicated create");
console.log("- gated Discord overlap notifications, component selection, two explicit confirmations and thread recovery: verified");


// A no-overlap notice opens one negotiation thread; near the deadline only
// eligible Operations recipients are pinged, and no match is forced.
addMatch.run("discord-conflict",now,now);
const conflictTeam=async(actor,team)=>{
 const url=new URL("https://zenith.test/api/activity/availability/fixtures/discord-conflict?teamKey="+team);
 return handleFixtureAvailability(new Request(url,{method:"PUT",body:JSON.stringify(submission([],0))}),url,db,"Zenith",actor,"discord-conflict");
};
assert((await conflictTeam(home,"home")).ok&&(await conflictTeam(away,"away")).ok,"conflict submissions failed");
sqlite.prepare("INSERT INTO staff_departments(league_id,department_key,display_name,created_by_tmid_number,created_at,updated_at) VALUES('Zenith','ops','Ops',10,?,?)").run(now,now);
sqlite.prepare("INSERT INTO staff_assignments(assignment_id,league_id,tmid_number,department,position,scope_type,starts_at,status,granted_by_tmid_number,created_at,updated_at) VALUES('ops-notice','Zenith',14,'ops','member','league',?,'active',10,?,?)").run(now,now,now);
const near=easternMidnight(day(4))-3600;
for(let i=0;i<10;i++)await queueAvailabilityNotices(discordEnv,db,"Zenith",near);
const conflictRows=sqlite.prepare("SELECT * FROM schedule_notification_outbox WHERE match_id='discord-conflict' AND kind='availability'").all();
assert(conflictRows.length===2,"conflict thread or escalation notice missing");
const conflictMessages=[],threads=[];
for(const row of conflictRows){
 const result=await notifyAvailability({...discordEnv,OPERATIONAL_DELIVERY_KEY:row.event_id},db,"Zenith",JSON.parse(row.payload_json),{now:near,deliver:async(...args)=>{conflictMessages.push(args);return {posted:true};},thread:async(...args)=>{threads.push(args);return {posted:true};}});
 assert(result.posted,"conflict notice not delivered");
}
assert(threads.length===1,"Ops escalation attempted to open another thread");
const opsNotice=conflictMessages.find(args=>args[5].includes("Operations assistance requested"));
assert(opsNotice&&opsNotice[6].mentionUsers.length===1&&opsNotice[6].mentionUsers[0]==="100000000000000014","Operations mention not scoped");
assert(state("discord-conflict").scheduled_start_at===null,"conflict escalation scheduled match");
console.log("- conflict thread only once and pre-deadline Operations escalation: verified");


// Rehearse the outbox migration against a pre-existing leased delivery.
const rehearsal=new DatabaseSync(":memory:");
rehearsal.exec("CREATE TABLE matches(league_id TEXT,match_id TEXT,PRIMARY KEY(league_id,match_id)); INSERT INTO matches VALUES('Zenith','existing');");
rehearsal.exec(await readFile(path.join(migrationsDir,"0025_schedule_notification_outbox.sql"),"utf8"));
rehearsal.prepare("INSERT INTO schedule_notification_outbox(event_id,league_id,match_id,schedule_version,kind,payload_json,state,attempts,next_attempt_at,lease_token,lease_until,created_at) VALUES('existing','Zenith','existing',1,'committed','{}','pending',2,?,'lease',?,?)").run(now,now+100,now-100);
const oldDelivery=rehearsal.prepare("SELECT * FROM schedule_notification_outbox").get();
rehearsal.exec(await readFile(path.join(migrationsDir,"0119_availability_notice_outbox.sql"),"utf8"));
assert(JSON.stringify(rehearsal.prepare("SELECT * FROM schedule_notification_outbox").get())===JSON.stringify(oldDelivery),"migration altered existing delivery");
assert(rehearsal.prepare("PRAGMA foreign_key_check").all().length===0,"outbox migration created FK violations");
rehearsal.close();
console.log("- outbox migration preserves pre-existing leases and retry history: verified");

await import('./test-practice-availability.mjs');
