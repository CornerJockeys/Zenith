-- Opt-in designation-based cap checks at the common immutable roster write boundary.
-- All writes in the originating D1 batch roll back if a new charged population fails.
CREATE TABLE roster_salary_cap_checks(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,roster_revision INTEGER NOT NULL,
 division TEXT NOT NULL,franchise_key TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN('checked','non_increasing')),
 calendar_revision INTEGER,week_key TEXT,
 main_half_units INTEGER,substitute_half_units INTEGER,
 PRIMARY KEY(league_id,season_id,roster_revision,division,franchise_key),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,calendar_revision,week_key) REFERENCES weekly_salary_snapshots(league_id,season_id,calendar_revision,week_key),
 CHECK((mode='non_increasing' AND calendar_revision IS NULL AND week_key IS NULL AND main_half_units IS NULL AND substitute_half_units IS NULL)
 OR (mode='checked' AND calendar_revision IS NOT NULL AND week_key IS NOT NULL AND main_half_units IS NOT NULL AND substitute_half_units IS NOT NULL))
);
CREATE TRIGGER roster_salary_cap_checks_no_update BEFORE UPDATE ON roster_salary_cap_checks BEGIN SELECT RAISE(ABORT,'salary_cap_check_immutable'); END;
CREATE TRIGGER roster_salary_cap_checks_no_delete BEFORE DELETE ON roster_salary_cap_checks BEGIN SELECT RAISE(ABORT,'salary_cap_check_immutable'); END;
-- Existing revisions lacking explicit enforcement retain their behavior.
CREATE TRIGGER division_roster_salary_cap_guard AFTER INSERT ON season_division_rosters BEGIN
 INSERT INTO roster_salary_cap_checks(league_id,season_id,roster_revision,division,franchise_key,mode,calendar_revision,week_key,main_half_units,substitute_half_units)
 SELECT NEW.league_id,NEW.season_id,NEW.revision,division,franchise_key,mode,
 CASE WHEN mode='checked' THEN calendar_revision END,
 CASE WHEN mode='checked' THEN week_key END,
 CASE WHEN mode='checked' THEN main_units END,
 CASE WHEN mode='checked' THEN sub_units END
 FROM (
 WITH policy AS (
  SELECT policy_json FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND revision=NEW.policy_revision
 ), rules AS (
  SELECT d.key AS division,d.value AS rule FROM policy,json_each(policy.policy_json,'$.salaryCap.divisions') d
  WHERE json_extract(d.value,'$.enforcement')='roster_transactions'
 ), groups AS (
  SELECT json_extract(g.value,'$.division') AS division,json_extract(g.value,'$.franchiseKey') AS franchise_key,g.value AS grp,r.rule
  FROM json_each(NEW.roster_json,'$.groups') g JOIN rules r ON r.division=json_extract(g.value,'$.division')
 ), previous AS (
  SELECT p.roster_json FROM season_division_rosters p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.revision-1 AND p.policy_revision=NEW.policy_revision
 ), old_groups AS (
  SELECT json_extract(g.value,'$.division') AS division,json_extract(g.value,'$.franchiseKey') AS franchise_key,g.value AS grp,r.rule
  FROM previous p,json_each(p.roster_json,'$.groups') g JOIN rules r ON r.division=json_extract(g.value,'$.division')
 ), populations AS (
  SELECT 1 AS fresh,* FROM groups UNION ALL SELECT 0 AS fresh,* FROM old_groups
 ), members AS (
  SELECT fresh,division,franchise_key,json_extract(x.value,'$.tmidNumber') AS tmid,'main' AS bucket FROM populations p,json_each(p.grp,'$.players') x
  UNION ALL
  SELECT fresh,division,franchise_key,json_extract(x.value,'$.tmidNumber'),
   CASE json_extract(p.rule,'$.substituteTreatment') WHEN 'count_designated' THEN 'main' WHEN 'separate_allowance' THEN 'substitutes' ELSE 'exempt' END
  FROM populations p,json_each(p.grp,'$.substitutePlayers') x
  UNION ALL
  SELECT fresh,division,franchise_key,json_extract(x.value,'$.tmidNumber'),
   CASE json_extract(p.rule,'$.displacedTreatment') WHEN 'count_designated' THEN 'main' ELSE 'exempt' END
  FROM populations p,json_each(p.grp,'$.displacedPlayers') x
 ), snapshots AS (
  SELECT s.calendar_revision,s.week_key FROM weekly_salary_snapshots s
  WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id
  AND s.calendar_revision=(SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
  AND s.created_at<=NEW.recorded_at AND s.week_starts_at<=NEW.effective_at AND NEW.effective_at<s.week_ends_at
 ), snapshot AS (
  SELECT calendar_revision,week_key FROM snapshots WHERE (SELECT COUNT(*) FROM snapshots)=1
 ), charges AS (
  SELECT m.division,m.franchise_key,m.tmid,m.bucket,h.salary_half_units AS units
  FROM members m LEFT JOIN snapshot s ON 1=1
  LEFT JOIN weekly_salary_snapshot_entries e ON e.league_id=NEW.league_id AND e.season_id=NEW.season_id AND e.calendar_revision=s.calendar_revision AND e.week_key=s.week_key AND e.tmid_number=m.tmid
  LEFT JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision
  WHERE m.fresh=1 AND m.bucket<>'exempt'
 ), totals AS (
  SELECT g.division,g.franchise_key,g.rule,
   CASE WHEN EXISTS(SELECT 1 FROM old_groups o WHERE o.division=g.division AND o.franchise_key=g.franchise_key)
    AND NOT EXISTS(SELECT 1 FROM members n WHERE n.fresh=1 AND n.division=g.division AND n.franchise_key=g.franchise_key AND n.bucket<>'exempt'
      AND NOT EXISTS(SELECT 1 FROM members o WHERE o.fresh=0 AND o.division=n.division AND o.franchise_key=n.franchise_key AND o.tmid=n.tmid AND o.bucket=n.bucket))
    THEN 'non_increasing' ELSE 'checked' END AS mode,
   (SELECT calendar_revision FROM snapshot) AS calendar_revision,(SELECT week_key FROM snapshot) AS week_key,
   (SELECT COUNT(*) FROM charges c WHERE c.division=g.division AND c.franchise_key=g.franchise_key AND c.units IS NULL) AS missing,
   (SELECT COALESCE(SUM(c.units),0) FROM charges c WHERE c.division=g.division AND c.franchise_key=g.franchise_key AND c.bucket='main') AS main_units,
   (SELECT COALESCE(SUM(c.units),0) FROM charges c WHERE c.division=g.division AND c.franchise_key=g.franchise_key AND c.bucket='substitutes') AS sub_units,
   (SELECT COUNT(*) FROM members m WHERE m.fresh=1 AND m.division=g.division AND m.franchise_key=g.franchise_key) AS member_count,
   (SELECT COUNT(DISTINCT m.tmid) FROM members m WHERE m.fresh=1 AND m.division=g.division AND m.franchise_key=g.franchise_key AND typeof(m.tmid)='integer' AND m.tmid>0) AS distinct_count
  FROM groups g
 )
 SELECT division,franchise_key,calendar_revision,week_key,mode,main_units,sub_units,
  CASE
   WHEN member_count<>distinct_count THEN RAISE(ABORT,'salary_cap_invalid_roster')
   WHEN mode='non_increasing' THEN 1
   WHEN NEW.effective_at<NEW.recorded_at THEN RAISE(ABORT,'salary_cap_historical_write_blocked')
   WHEN calendar_revision IS NULL THEN RAISE(ABORT,'salary_cap_snapshot_required')
   WHEN main_units>json_extract(rule,'$.cap')*2 OR (json_extract(rule,'$.substituteTreatment')='separate_allowance' AND sub_units>json_extract(rule,'$.substituteAllowance')*2) THEN RAISE(ABORT,'salary_cap_exceeded')
   WHEN missing>0 THEN RAISE(ABORT,'salary_cap_salary_missing')
   ELSE 1 END AS valid
 FROM totals
 ) WHERE valid=1;
END;
