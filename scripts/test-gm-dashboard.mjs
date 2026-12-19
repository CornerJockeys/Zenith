import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {projectDashboardAssignments,assignmentCoversScope,canActForFranchise} from '../backend/api/src/franchise-access.js';

const source=path=>readFileSync(new URL('../activity/src/'+path,import.meta.url),'utf8');
const moduleFrom=async(path,replaceImports)=>import('data:text/javascript,'+encodeURIComponent(replaceImports(stripTypeScriptTypes(source(path)))));

test('self-only role DTO excludes unknown staff roles and internal IDs',()=>{
 const rows=['gm','agm','captain','member','admin'].map(position=>({position,franchiseKey:'a',assignmentId:'private',tmidNumber:3,startsAt:10,temporary:true,endsAt:999}));
 const projected=projectDashboardAssignments(rows);
 assert.deepEqual(projected.map(x=>x.position),['gm','agm','captain']);
 assert.deepEqual(Object.keys(projected[0]),['franchiseKey','position','temporary','endsAt']);
 const http=readFileSync(new URL('../backend/api/src/activity-http.js',import.meta.url),'utf8');
 assert.match(http,/leagueContext&&player\?\.membershipStatus==="active"/);
 assert.match(http,/getActiveFranchiseAssignments\(db,leagueId,auth\.principal\.userId\)/);
});

test('franchise dashboard denies wrong server, inactive actor, expired role and unrelated franchise',async()=>{
 const {dashboardFranchises}=await moduleFrom('gm-dashboard.ts',s=>s.replace(/^import .*;\s*$/gm,''));
 const teams=[{franchiseKey:'a'},{franchiseKey:'b'},{franchiseKey:'c'}];
 const ctx={serverScope:'league',player:{membershipStatus:'active'},franchiseStaff:[{franchiseKey:'a',position:'gm',endsAt:null},{franchiseKey:'b',position:'captain',endsAt:0},{franchiseKey:'c',position:'member',endsAt:null}]};
 assert.deepEqual(dashboardFranchises(ctx,teams),[teams[0]]);
 assert.deepEqual(dashboardFranchises({...ctx,serverScope:'staff'},teams),[]);
 assert.deepEqual(dashboardFranchises({...ctx,player:{membershipStatus:'inactive'}},teams),[]);
 assert.deepEqual(dashboardFranchises({...ctx,franchiseStaff:[]},teams),[]);
});

const fixture=(id,home,away,acting=['a','b'])=>({matchId:id,seasonId:'s',stage:'regular',roundKey:'Week 1',division:'ML',homeTeamKey:home,awayTeamKey:away,status:'scheduled',scheduledStartAt:1893456000,scheduleVersion:1,proposals:[],access:{canPropose:true,canForce:true,actingFranchises:acting,responseTeams:[home,away],administratorAssistance:true,actorTmidNumber:1}});

test('franchise scheduling filters fixtures, denies admin assistance and keeps explicit own team identity',async()=>{
 const {restrictFranchiseMatches,mountMatchesPanel}=await moduleFrom('matches.ts',s=>s.replace(/import \{\s*runButtonAction,[\s\S]*?\} from ['"]\.\/ui-actions['"];?/, 'const runButtonAction=()=>{}, showActionMessage=()=>{};').replace(/import \{ installMatchDayControls \} from ['"]\.\/match-day['"];?/, 'const installMatchDayControls=()=>{};').replace(/import \{mountFixtureAvailability\} from ['"]\.\/availability['"];?/, 'const mountFixtureAvailability=()=>{};'));
 const rows=[fixture('ab','a','b'),fixture('bc','b','c'),fixture('ax','a','x',[])];
 const scoped=restrictFranchiseMatches(rows,'a');
 assert.deepEqual(scoped.map(x=>x.matchId),['ab','ax']);
 assert.deepEqual(scoped[0].access.actingFranchises,['a']);
 assert.deepEqual(scoped[0].access.responseTeams,['a']);
 assert.equal(scoped[0].access.canForce,false);
 assert.equal(scoped[0].access.administratorAssistance,false);
 assert.equal(scoped[1].access.canPropose,false);
 assert.equal(rows[0].access.canForce,true);
 const panel={innerHTML:'',querySelectorAll:()=>[]};
 mountMatchesPanel(panel,async()=>({matches:rows}),'s',async()=>{},'a');
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(panel.innerHTML,/name="proposerTeamKey" value="a"/);
 assert.doesNotMatch(panel.innerHTML,/data-match-id="bc"|data-force-schedule|data-match-day-open/);
 const normal={innerHTML:'',querySelectorAll:()=>[]};
 mountMatchesPanel(normal,async()=>({matches:rows}),'s',async()=>{});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(normal.innerHTML,/data-force-schedule|data-match-day-open/);
 assert.match(normal.innerHTML,/data-match-id="bc"/);
});

test('captain authority requires exact franchise, season and division; AGM stays outside scheduling votes',()=>{
 const captain={franchiseKey:'a',position:'captain',captainSeasonId:'s1',captainDivision:'ML'};
 assert.equal(assignmentCoversScope(captain,'a','s1','ML'),true);
 for(const args of [['b','s1','ML'],['a','s2','ML'],['a','s1','AL'],['a','s1',null]])
   assert.equal(assignmentCoversScope(captain,...args),false);
 assert.equal(assignmentCoversScope({...captain,captainSeasonId:null,captainDivision:null},'a','s1','ML'),false);
 for(const position of ['gm','agm']) assert.equal(assignmentCoversScope({franchiseKey:'a',position},'a','s2','AL'),true);
 assert.equal(canActForFranchise({franchiseAssignments:[{franchiseKey:'a',position:'agm'}]},'a',{season_id:'s1',division:'ML'}),false);
});

test('competitive journal scope fences reject wrong tier and legacy captain even without API preflight',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 CREATE TABLE league_admins(league_id,tmid_number,status);
 CREATE TABLE franchise_staff_assignments(assignment_id,league_id,franchise_key,tmid_number,position,status,starts_at,ends_at,captain_season_id,captain_division);
 CREATE TABLE season_competition_policies(league_id,season_id,revision,policy_json);
 CREATE TABLE competition_substitute_transactions(league_id,season_id,division,franchise_key,actor_tmid_number,policy_revision,effective_at);
 CREATE TABLE competition_substitute_amendments(league_id,season_id,division,franchise_key,actor_tmid_number,policy_revision,effective_at);
 CREATE TABLE ncp_withdrawal_proposals(proposal_id,league_id,event_id);
 CREATE TABLE ncp_withdrawal_votes(proposal_id,league_id,team_key,actor_tmid_number,recorded_at);
 CREATE TABLE league_competition_events(event_id,season_id,fixture_division);
 CREATE TABLE matches(league_id,match_id,schedule_version,season_id,division);
 CREATE TABLE match_pick_ban_team_actions(league_id,match_id,schedule_version,assignment_id);
 INSERT INTO franchise_staff_assignments VALUES('wrong','z','a',1,'captain','active',1,NULL,'s1','AL'),('right','z','a',2,'captain','active',1,NULL,'s1','ML'),('legacy','z','a',3,'captain','active',1,NULL,NULL,NULL),('gm','z','a',4,'gm','active',1,NULL,NULL,NULL),('old','z','a',5,'captain','active',1,NULL,'s0','ML');
 INSERT INTO season_competition_policies VALUES('z','s1',1,'{"rosterManagement":{"transactions":{"staffApprovalRequired":false,"leadershipRoles":["gm","captain"]}}}');
 INSERT INTO ncp_withdrawal_proposals VALUES('p','z',1);
 INSERT INTO league_competition_events VALUES(1,'s1','ML');
 INSERT INTO matches VALUES('z','m',1,'s1','ML');
 `);
 sql.exec(readFileSync(new URL('../backend/api/migrations/0120_captain_competitive_authority.sql',import.meta.url),'utf8'));
 for(const table of ['competition_substitute_transactions','competition_substitute_amendments']){
   const stmt=sql.prepare("INSERT INTO "+table+" VALUES('z','s1','ML','a',?,1,100)");
   for(const actor of [1,3,5]) assert.throws(()=>stmt.run(actor),/substitute_authority_required/);
   for(const actor of [2,4]) stmt.run(actor);
 }
 const vote=sql.prepare("INSERT INTO ncp_withdrawal_votes VALUES('p','z','a',?,100)");
 for(const actor of [1,3,5]) assert.throws(()=>vote.run(actor),/ncp_withdrawal_context_changed/);
 for(const actor of [2,4]) vote.run(actor);
 const pick=sql.prepare("INSERT INTO match_pick_ban_team_actions VALUES('z','m',1,?)");
 for(const assignment of ['wrong','legacy','old']) assert.throws(()=>pick.run(assignment),/pick_ban_team_context_changed/);
 for(const assignment of ['right','gm']) pick.run(assignment);
 sql.close();
});
