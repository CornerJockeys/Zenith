ALTER TABLE match_publications ADD COLUMN publication_method TEXT NOT NULL DEFAULT 'normal' CHECK(publication_method IN('normal','administrative_push'));
ALTER TABLE match_publications ADD COLUMN source_submission_id TEXT REFERENCES match_replay_submissions(submission_id);
ALTER TABLE match_publications ADD COLUMN actor_tmid_number INTEGER;
ALTER TABLE match_publications ADD COLUMN input_revision INTEGER;
ALTER TABLE match_publications ADD COLUMN verifier_status TEXT;
ALTER TABLE match_publications ADD COLUMN override_reason TEXT;
ALTER TABLE match_publications ADD COLUMN review_json TEXT;
CREATE TRIGGER verification_publication_guard BEFORE INSERT ON match_publications WHEN NEW.input_revision IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM matches m WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.verification_input_revision=NEW.input_revision AND m.status IN('scheduled','played') AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_ncp_cases n WHERE n.league_id=m.league_id AND n.match_id=m.match_id AND n.schedule_version=m.schedule_version AND n.status='pending')) THEN RAISE(ABORT,'publication_inputs_changed') END;
END;
