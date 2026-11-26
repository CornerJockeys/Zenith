// Explicit operator action; never use production data or mutate an existing fixture.
export async function seedSandboxFixtures(env,leagueId){
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="testing")throw Error("test_environment_required");
 const db=env.OPS_CONTROL_DB, now=Math.floor(Date.now()/1000);
 const season="sandbox-weekend",home="sandbox-home",away="sandbox-away";
 const players=Array.from({length:4},(_,i)=>({tmid:900001+i,discordId:"99000000000000000"+(i+1),accountId:"00000000-0000-4000-8000-"+String(900001+i).padStart(12,"0"),team:i<2?home:away}));
 const matchId="sandbox-match-1",scrimId="sandbox-scrim-1";
 const existing=await db.prepare("SELECT season_id FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,season).first();
 if(existing)return {status:"already_seeded",seasonId:season,matchId,scrimId,players};
 const statements=[];
 const add=(sql,...args)=>statements.push(db.prepare(sql).bind(...args));
 for(const p of players)add("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",leagueId,p.tmid,p.discordId,"Sandbox "+p.tmid,"Sandbox "+p.tmid,"https://trackmania.io/#/player/"+p.accountId,p.accountId,players[0].discordId,now,now);
 add("INSERT INTO seasons(league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES(?,?,?,'active',?,?,?)",leagueId,season,"Sandbox Weekend",players[0].tmid,now,now);
 for(const [key,name,short] of [[home,"Sandbox Home","SH"],[away,"Sandbox Away","SA"]])add("INSERT INTO franchises(league_id,franchise_key,display_name,short_name,status,created_by_tmid_number,created_at,updated_at) VALUES(?,?,?,?,'active',?,?,?)",leagueId,key,name,short,players[0].tmid,now,now);
 for(const p of players)add("INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,assigned_by_tmid_number,created_at,updated_at) VALUES(?,?,?,?,?,'player','active',?,?,?,?)","sandbox-roster-"+p.tmid,leagueId,season,p.team,p.tmid,now,players[0].tmid,now,now);
 add("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,created_at,updated_at) VALUES(?,?,?,'regular','week-1','2v2',?,?,'unscheduled',?,?)",leagueId,matchId,season,home,away,now,now);
 add("INSERT INTO scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,created_at) VALUES(?,?,?,?,'development',?)",leagueId,scrimId,season,"sandbox",now);
 for(const p of players)add("INSERT INTO scrim_intake_participants(league_id,scrim_id,tmid_number) VALUES(?,?,?)",leagueId,scrimId,p.tmid);
 await db.batch(statements);
 return {status:"seeded",seasonId:season,matchId,scrimId,players};
}

export async function createSandboxRun(env,leagueId){
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="testing")throw Error("test_environment_required");
 const seed=await seedSandboxFixtures(env,leagueId);
 const db=env.OPS_CONTROL_DB,now=Math.floor(Date.now()/1000),id=crypto.randomUUID();
 const matchId="sandbox-match-"+id,scrimId="sandbox-scrim-"+id;
 await db.batch([
 db.prepare("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,created_at,updated_at) VALUES(?,?,?,'regular',?,'2v2',?,?,'unscheduled',?,?)").bind(leagueId,matchId,seed.seasonId,"sandbox-"+id,"sandbox-home","sandbox-away",now,now),
 db.prepare("INSERT INTO scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,created_at) VALUES(?,?,?,?,'development',?)").bind(leagueId,scrimId,seed.seasonId,"sandbox",now),
 ...seed.players.map(p=>db.prepare("INSERT INTO scrim_intake_participants(league_id,scrim_id,tmid_number) VALUES(?,?,?)").bind(leagueId,scrimId,p.tmid))
 ]);
 return {...seed,status:"created",matchId,scrimId};
}
