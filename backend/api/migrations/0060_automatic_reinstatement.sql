-- Required legacy human FKs are source reviewers for automatic executions,
-- never the executor. Explicit mode is retained in each immutable record.
ALTER TABLE competition_reinstatement_clearances ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'staff' CHECK(execution_mode IN('staff','automatic'));
ALTER TABLE competition_roster_reinstatements ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'staff' CHECK(execution_mode IN('staff','automatic'));
ALTER TABLE season_division_rosters ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'staff' CHECK(execution_mode IN('staff','automatic'));
ALTER TABLE competition_eligibility_reviews ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'staff' CHECK(execution_mode IN('staff','automatic'));
CREATE TRIGGER automatic_reinstatement_clearance_source BEFORE INSERT ON competition_reinstatement_clearances WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM competition_displaced_eligibility_reviews e WHERE e.displacement_id=NEW.displacement_id AND e.effective_at=NEW.personal_review_at AND e.actor_tmid_number=NEW.actor_tmid_number) THEN RAISE(ABORT,'reinstatement_source_reviewer_changed') END;
END;
CREATE TRIGGER automatic_reinstatement_source BEFORE INSERT ON competition_roster_reinstatements WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM competition_displaced_eligibility_reviews e JOIN season_competition_policies p ON p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision WHERE e.displacement_id=NEW.displacement_id AND e.effective_at=NEW.personal_review_at AND e.actor_tmid_number=NEW.actor_tmid_number AND json_extract(p.policy_json,'$.rosterManagement.reinstatement.returnMode')='automatic_vacancy') THEN RAISE(ABORT,'reinstatement_automatic_disabled') END;
END;
CREATE TRIGGER automatic_roster_revision_source BEFORE INSERT ON season_division_rosters WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM competition_roster_reinstatements a WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.new_roster_revision=NEW.revision AND a.effective_at=NEW.effective_at AND a.policy_revision=NEW.policy_revision AND a.actor_tmid_number=NEW.actor_tmid_number AND a.execution_mode='automatic') THEN RAISE(ABORT,'reinstatement_automatic_source_required') END;
END;
CREATE TRIGGER automatic_eligibility_review_source BEFORE INSERT ON competition_eligibility_reviews WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM competition_roster_reinstatements a JOIN competition_displaced_eligibility_reviews e ON e.displacement_id=a.displacement_id AND e.effective_at=a.personal_review_at WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.division=NEW.division AND a.franchise_key=NEW.franchise_key AND a.slot_key=NEW.slot_key AND a.tmid_number=NEW.reviewed_tmid_number AND a.new_roster_revision=NEW.roster_revision AND a.effective_at=NEW.effective_at AND a.policy_revision=NEW.policy_revision AND a.actor_tmid_number=NEW.actor_tmid_number AND a.execution_mode='automatic' AND e.decision=NEW.decision AND e.eligible_from=NEW.eligible_from AND e.eligible_through=NEW.eligible_through) THEN RAISE(ABORT,'reinstatement_automatic_source_required') END;
END;
CREATE TABLE reinstatement_automatic_attempts (
 displacement_id TEXT PRIMARY KEY REFERENCES competition_roster_displacements(transaction_id),
 attempt_count INTEGER NOT NULL CHECK(attempt_count>0),next_attempt_at INTEGER NOT NULL,last_code TEXT NOT NULL
);
