// Snapshots are immutable once written; changes create a new version.
// Invokers must check admin authority before allowing a new snapshot version.
export async function getLatestMatchVerificationSnapshot(db,leagueId,matchId) {
  if(!db)throw new TypeError("database_required");
  const row=await db.prepare(`SELECT snapshot_json, version FROM match_verification_snapshots
    WHERE league_id=? AND match_id=? ORDER BY version DESC LIMIT 1`).bind(leagueId,matchId).first();
  if(!row)return null;
  const snapshot=JSON.parse(row.snapshot_json);
  return {...snapshot,version:String(row.version),resolution:{...(snapshot.resolution??{}),source:"locked_snapshot",historicalSnapshot:snapshot.resolution?.source==="staff_reviewed_current_d1"?false:true,locked:true}};
}
export async function lockMatchVerificationSnapshot(db,{leagueId,matchId,snapshot,actorTmidNumber}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId||!snapshot||typeof snapshot!=="object")throw new TypeError("invalid_snapshot");
  if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1)throw new TypeError("authorized_actor_required");
  if(snapshot.match?.matchId!==matchId)throw new TypeError("snapshot_match_mismatch");
  if(snapshot.resolution?.unresolved?.length)throw new TypeError("unresolved_snapshot_configuration");
  if(!Array.isArray(snapshot.players)||!snapshot.players.length)throw new TypeError("missing_snapshot_roster");
  if(snapshot.rules?.formatKnown!==true||(snapshot.rules?.enforceUsage===true&&snapshot.rules?.usageKnown!==true)||(snapshot.rules?.enforceEligibility===true&&snapshot.rules?.playerEligibilityKnown!==true))throw new TypeError("incomplete_snapshot_rules");
  if(!Array.isArray(snapshot.maps?.allowedUids)&&!Array.isArray(snapshot.maps?.orderedUids))throw new TypeError("missing_snapshot_maps");
  if(!Number.isSafeInteger(snapshot.rules?.expectedParticipants)||snapshot.rules.expectedParticipants<1)throw new TypeError("missing_expected_participants");
  if(snapshot.rules?.enforceSkillDivisions===true&&!(snapshot.match?.skillDivision??snapshot.match?.division))throw new TypeError("missing_skill_division");
  for(const player of snapshot.players){
    if(!player||!player.franchiseKey||!(player.login||player.name))throw new TypeError("incomplete_roster_identity");
    if((snapshot.rules.enforceEligibility===true&&typeof player.eligible!=="boolean")||(snapshot.rules.enforceUsage===true&&typeof player.usageAllowed!=="boolean"))throw new TypeError("unresolved_player_permissions");
    if(snapshot.rules.enforceSkillDivisions===true&&!player.division)throw new TypeError("unresolved_player_division");
  }

  const next=await db.prepare(`SELECT COALESCE(MAX(version),0)+1 AS next_version FROM match_verification_snapshots
    WHERE league_id=? AND match_id=?`).bind(leagueId,matchId).first();
  const version=Number(next?.next_version);
  if(!Number.isSafeInteger(version)||version<1)throw new Error("snapshot_version_unavailable");
  const frozen=JSON.parse(JSON.stringify(snapshot));
  delete frozen.version;
  const snapshotId=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
  // The unique (league_id,match_id,version) constraint protects concurrent version writes.
  await db.prepare(`INSERT INTO match_verification_snapshots
    (snapshot_id,league_id,match_id,version,snapshot_json,created_at,created_by_tmid_number)
    VALUES(?,?,?,?,?,?,?)`)
    .bind(snapshotId,leagueId,matchId,version,JSON.stringify(frozen),now,actorTmidNumber).run();
  return {snapshotId,version:String(version)};
}
