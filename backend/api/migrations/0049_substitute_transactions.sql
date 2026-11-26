-- Atomic transaction audit and frozen expiry term. Original roster revisions remain immutable.
CREATE TABLE competition_substitute_transactions (
 transaction_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, franchise_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN('sign','release')), membership_id TEXT NOT NULL, tmid_number INTEGER NOT NULL, slot_key TEXT NOT NULL,
 policy_revision INTEGER NOT NULL, previous_roster_revision INTEGER NOT NULL, new_roster_revision INTEGER NOT NULL,
 expected_generation INTEGER NOT NULL, effective_at INTEGER NOT NULL CHECK(effective_at>0), expires_at INTEGER,
 calendar_revision INTEGER, round_key TEXT, actor_tmid_number INTEGER NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 UNIQUE(league_id,season_id,new_roster_revision),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,previous_roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,franchise_key) REFERENCES franchises(league_id,franchise_key),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(new_roster_revision=previous_roster_revision+1),
 CHECK((action='sign' AND expires_at>effective_at) OR (action='release' AND expires_at IS NULL))
);
CREATE INDEX substitute_transaction_scope ON competition_substitute_transactions(league_id,season_id,division,franchise_key,action,effective_at);
CREATE TRIGGER substitute_transaction_guard BEFORE INSERT ON competition_substitute_transactions BEGIN
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0) OR NEW.previous_roster_revision IS NOT (SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id) OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1) THEN RAISE(ABORT,'substitute_context_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN franchises f ON f.league_id=s.league_id WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('registration','active') AND f.franchise_key=NEW.franchise_key AND f.status='active') THEN RAISE(ABORT,'substitute_scope_inactive') END;
 SELECT CASE WHEN NEW.calendar_revision IS NOT NULL AND NEW.calendar_revision IS NOT (SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=NEW.league_id AND season_id=NEW.season_id) THEN RAISE(ABORT,'substitute_calendar_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') AND NOT EXISTS(
 SELECT 1 FROM franchise_staff_assignments a JOIN season_competition_policies p ON p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision
 WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.franchise_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND a.starts_at<=NEW.effective_at AND (a.ends_at IS NULL OR a.ends_at>NEW.effective_at)
 AND json_extract(p.policy_json,'$.rosterManagement.transactions.staffApprovalRequired')=0
 AND a.position IN (SELECT value FROM json_each(p.policy_json,'$.rosterManagement.transactions.leadershipRoles'))
 ) THEN RAISE(ABORT,'substitute_authority_required') END;
END;
CREATE TRIGGER substitute_transaction_no_update BEFORE UPDATE ON competition_substitute_transactions BEGIN SELECT RAISE(ABORT,'substitute_transaction_immutable'); END;
CREATE TRIGGER substitute_transaction_no_delete BEFORE DELETE ON competition_substitute_transactions BEGIN SELECT RAISE(ABORT,'substitute_transaction_immutable'); END;
