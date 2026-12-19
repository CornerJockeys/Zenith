-- Additional authorization fences preserve the historical guards and journals.
-- An unscoped captain is not authorized to act for a competitive tier.
CREATE TRIGGER substitute_transaction_captain_scope_guard BEFORE INSERT ON competition_substitute_transactions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') AND NOT EXISTS(
 SELECT 1 FROM franchise_staff_assignments a JOIN season_competition_policies p ON p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision
 WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.franchise_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND a.starts_at<=NEW.effective_at AND (a.ends_at IS NULL OR a.ends_at>NEW.effective_at)
 AND json_extract(p.policy_json,'$.rosterManagement.transactions.staffApprovalRequired')=0
 AND a.position IN (SELECT value FROM json_each(p.policy_json,'$.rosterManagement.transactions.leadershipRoles'))
 AND (a.position<>'captain' OR (a.captain_season_id=NEW.season_id AND a.captain_division=NEW.division))
 ) THEN RAISE(ABORT,'substitute_authority_required') END;
END;
CREATE TRIGGER substitute_amendment_captain_scope_guard BEFORE INSERT ON competition_substitute_amendments BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') AND NOT EXISTS(
 SELECT 1 FROM franchise_staff_assignments a JOIN season_competition_policies p ON p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision
 WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.franchise_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND a.starts_at<=NEW.effective_at AND (a.ends_at IS NULL OR a.ends_at>NEW.effective_at)
 AND json_extract(p.policy_json,'$.rosterManagement.transactions.staffApprovalRequired')=0
 AND a.position IN (SELECT value FROM json_each(p.policy_json,'$.rosterManagement.transactions.leadershipRoles'))
 AND (a.position<>'captain' OR (a.captain_season_id=NEW.season_id AND a.captain_division=NEW.division))
 ) THEN RAISE(ABORT,'substitute_authority_required') END;
END;
CREATE TRIGGER ncp_withdrawal_captain_scope_guard BEFORE INSERT ON ncp_withdrawal_votes BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM ncp_withdrawal_proposals p JOIN league_competition_events e ON e.event_id=p.event_id
 JOIN franchise_staff_assignments a ON a.league_id=NEW.league_id AND a.franchise_key=NEW.team_key AND a.tmid_number=NEW.actor_tmid_number
 WHERE p.proposal_id=NEW.proposal_id AND p.league_id=NEW.league_id
 AND a.status='active' AND a.starts_at<=NEW.recorded_at AND (a.ends_at IS NULL OR a.ends_at>NEW.recorded_at)
 AND (a.position IN('gm','agm') OR (a.position='captain' AND a.captain_season_id=e.season_id AND a.captain_division=e.fixture_division))
 ) THEN RAISE(ABORT,'ncp_withdrawal_context_changed') END;
END;
CREATE TRIGGER pick_ban_captain_scope_guard BEFORE INSERT ON match_pick_ban_team_actions BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM matches m JOIN franchise_staff_assignments a ON a.assignment_id=NEW.assignment_id
 WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.schedule_version=NEW.schedule_version
 AND (a.position IN('gm','agm') OR (a.position='captain' AND a.captain_season_id=m.season_id AND a.captain_division=m.division))
 ) THEN RAISE(ABORT,'pick_ban_team_context_changed') END;
END;
