import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {projectDashboardAssignments} from '../backend/api/src/franchise-access.js';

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
