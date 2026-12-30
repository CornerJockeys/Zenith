-- Season-wide GM transaction windows. A null interval locks transactions immediately.
CREATE TABLE season_transaction_windows (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 starts_at INTEGER, ends_at INTEGER, actor_tmid_number INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK((starts_at IS NULL AND ends_at IS NULL) OR (starts_at>0 AND ends_at>starts_at))
);
CREATE TRIGGER season_transaction_window_guard BEFORE INSERT ON season_transaction_windows BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.revision<>COALESCE((SELECT MAX(revision) FROM season_transaction_windows WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0)+1
 THEN RAISE(ABORT,'transaction_window_conflict') END;
END;
CREATE TRIGGER season_transaction_window_no_update BEFORE UPDATE ON season_transaction_windows BEGIN SELECT RAISE(ABORT,'transaction_window_immutable'); END;
CREATE TRIGGER season_transaction_window_no_delete BEFORE DELETE ON season_transaction_windows BEGIN SELECT RAISE(ABORT,'transaction_window_immutable'); END;
CREATE TABLE season_player_transactions (
 transaction_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, season_id TEXT NOT NULL,
 division TEXT NOT NULL, franchise_key TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN('sign','release')),
 membership_id TEXT NOT NULL, tmid_number INTEGER NOT NULL, slot_key TEXT NOT NULL,
 window_revision INTEGER NOT NULL, policy_revision INTEGER NOT NULL, previous_roster_revision INTEGER NOT NULL,
 new_roster_revision INTEGER NOT NULL, expected_generation INTEGER NOT NULL,
 actor_tmid_number INTEGER NOT NULL, effective_at INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 UNIQUE(league_id,season_id,new_roster_revision),
 FOREIGN KEY(league_id,season_id,window_revision) REFERENCES season_transaction_windows(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,previous_roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,franchise_key) REFERENCES franchises(league_id,franchise_key),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(new_roster_revision=previous_roster_revision+1)
);
CREATE TRIGGER season_player_transaction_guard BEFORE INSERT ON season_player_transactions BEGIN
 SELECT CASE WHEN NEW.window_revision IS NOT (SELECT MAX(revision) FROM season_transaction_windows WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 OR NOT EXISTS(SELECT 1 FROM season_transaction_windows WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND revision=NEW.window_revision AND starts_at<=NEW.effective_at AND NEW.effective_at<ends_at)
 THEN RAISE(ABORT,'transaction_window_closed') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.previous_roster_revision IS NOT (SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 THEN RAISE(ABORT,'transaction_context_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN franchises f ON f.league_id=s.league_id
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('registration','active') AND f.franchise_key=NEW.franchise_key AND f.status='active')
 OR NOT EXISTS(SELECT 1 FROM franchise_staff_assignments a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number
 WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.franchise_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active'
 AND p.membership_status='active' AND a.position IN('gm','agm') AND a.starts_at<=NEW.effective_at AND (a.ends_at IS NULL OR a.ends_at>NEW.effective_at))
 THEN RAISE(ABORT,'transaction_authority_required') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM competition_match_lineups l JOIN matches m ON m.league_id=l.league_id AND m.match_id=l.match_id WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id AND m.status='scheduled' AND m.schedule_version=l.schedule_version AND m.scheduled_start_at>=NEW.effective_at)
 THEN RAISE(ABORT,'transaction_lineup_locked') END;
 SELECT CASE WHEN NEW.action='sign' AND (NOT EXISTS(SELECT 1 FROM season_registrations r JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number
 WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.tmid_number=NEW.tmid_number AND r.status='active' AND p.membership_status='active')
 OR EXISTS(SELECT 1 FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number
 JOIN player_records target ON target.league_id=p.league_id AND target.tmid_number=NEW.tmid_number
 WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.status='active' AND (m.left_at IS NULL OR m.left_at>NEW.effective_at)
 AND (p.tmid_number=target.tmid_number OR p.tm_account_id=target.tm_account_id)))
 THEN RAISE(ABORT,'transaction_player_affiliated') END;
 SELECT CASE WHEN NEW.action='release' AND NOT EXISTS(SELECT 1 FROM season_roster_memberships m WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.membership_id=NEW.membership_id AND m.franchise_key=NEW.franchise_key AND m.tmid_number=NEW.tmid_number AND m.role_key='player' AND m.status='active')
 THEN RAISE(ABORT,'transaction_context_changed') END;
 SELECT CASE WHEN NEW.action='sign' AND NOT EXISTS(SELECT 1 FROM season_competition_policies p
 WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision
 AND EXISTS(SELECT 1 FROM json_each(p.policy_json,'$.salaryCap.divisions') d WHERE d.key=NEW.division AND json_extract(d.value,'$.enforcement')='roster_transactions'))
 THEN RAISE(ABORT,'transaction_salary_cap_unconfigured') END;
END;
CREATE TRIGGER season_player_transaction_no_update BEFORE UPDATE ON season_player_transactions BEGIN SELECT RAISE(ABORT,'transaction_immutable'); END;
CREATE TRIGGER season_player_transaction_no_delete BEFORE DELETE ON season_player_transactions BEGIN SELECT RAISE(ABORT,'transaction_immutable'); END;
