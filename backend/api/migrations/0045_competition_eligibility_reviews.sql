-- Eligibility reviews belong to a stable slot's eligibility epoch, not its usage epoch.
CREATE TABLE competition_eligibility_reviews (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, franchise_key TEXT NOT NULL,
 slot_key TEXT NOT NULL, epoch_revision INTEGER NOT NULL, effective_at INTEGER NOT NULL CHECK(effective_at>0),
 policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL, reviewed_tmid_number INTEGER NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN('window','ineligible')),
 eligible_from TEXT, eligible_through TEXT,
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 source_reference TEXT NOT NULL CHECK(length(source_reference) BETWEEN 1 AND 500), recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,division,franchise_key,slot_key,epoch_revision,effective_at),
 FOREIGN KEY(league_id,season_id,epoch_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,franchise_key) REFERENCES franchises(league_id,franchise_key),
 FOREIGN KEY(league_id,reviewed_tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK((decision='window' AND eligible_from IS NOT NULL AND eligible_through IS NOT NULL AND eligible_from<=eligible_through) OR (decision='ineligible' AND eligible_from IS NULL AND eligible_through IS NULL))
);
CREATE TRIGGER eligibility_review_no_update BEFORE UPDATE ON competition_eligibility_reviews BEGIN SELECT RAISE(ABORT,'eligibility_review_immutable'); END;
CREATE TRIGGER eligibility_review_no_delete BEFORE DELETE ON competition_eligibility_reviews BEGIN SELECT RAISE(ABORT,'eligibility_review_immutable'); END;
CREATE TRIGGER eligibility_review_guard BEFORE INSERT ON competition_eligibility_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NEW.roster_revision IS NOT (SELECT revision FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 THEN RAISE(ABORT,'eligibility_context_changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM competition_eligibility_reviews r WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.division=NEW.division AND r.franchise_key=NEW.franchise_key AND r.slot_key=NEW.slot_key AND r.epoch_revision=NEW.epoch_revision AND r.effective_at>=NEW.effective_at) THEN RAISE(ABORT,'eligibility_review_out_of_order') END;
END;
CREATE TRIGGER eligibility_review_generation AFTER INSERT ON competition_eligibility_reviews BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND division=NEW.division AND status='scheduled' AND scheduled_start_at>=NEW.effective_at AND NEW.franchise_key IN(home_team_key,away_team_key);
END;
