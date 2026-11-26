-- Preserve method (normal vs Admin Push) independently from execution authority.
ALTER TABLE match_publications ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'unspecified' CHECK(execution_mode IN('unspecified','staff','automatic'));
CREATE TRIGGER automatic_publication_guard BEFORE INSERT ON match_publications WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NEW.publication_method<>'normal' OR NEW.actor_tmid_number IS NOT NULL OR NEW.override_reason IS NOT NULL OR NEW.verifier_status IS NOT 'pass' OR NEW.input_revision IS NULL THEN RAISE(ABORT,'invalid_automatic_publication') END;
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id AND s.status='active'
 JOIN current_match_completion c ON c.league_id=m.league_id AND c.match_id=m.match_id
 JOIN match_verification_cases v ON v.league_id=m.league_id AND v.match_id=m.match_id
 JOIN match_play_confirmations h ON h.league_id=m.league_id AND h.match_id=m.match_id AND h.schedule_version=m.schedule_version AND h.team_key=m.home_team_key
 JOIN match_play_confirmations a ON a.league_id=m.league_id AND a.match_id=m.match_id AND a.schedule_version=m.schedule_version AND a.team_key=m.away_team_key
 WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.status='scheduled' AND m.scheduled_start_at<=NEW.published_at
 AND c.completed_at+c.window_seconds<NEW.published_at
 AND h.response='played' AND a.response='played' AND h.actor_tmid_number<>a.actor_tmid_number
 AND v.case_id=NEW.verification_case_id AND v.revision=NEW.verification_revision AND v.input_revision=NEW.input_revision AND v.status='pass' AND v.staff_inbox_item_id IS NULL
 AND EXISTS(SELECT 1 FROM league_settings l WHERE l.league_id=m.league_id AND l.setting_key='verification.auto_publish' AND l.setting_json='true')
 AND EXISTS(SELECT 1 FROM match_replay_submissions r JOIN match_replay_parsed d ON d.submission_id=r.submission_id AND d.league_id=r.league_id AND d.match_id=r.match_id WHERE r.league_id=m.league_id AND r.match_id=m.match_id AND r.receipt_schedule_version=m.schedule_version AND r.submission_id=NEW.source_submission_id AND r.provenance_version=1 AND r.status='parsed' AND r.raw_archived_at IS NOT NULL AND r.raw_object_key IS NOT NULL AND r.credited_franchise_key IN(m.home_team_key,m.away_team_key))
 AND EXISTS(SELECT 1 FROM match_replay_submissions r JOIN match_replay_submissions q ON q.league_id=r.league_id AND q.match_id=r.match_id AND q.receipt_schedule_version=r.receipt_schedule_version
 WHERE r.league_id=m.league_id AND r.match_id=m.match_id AND r.receipt_schedule_version=m.schedule_version AND r.credited_franchise_key=m.home_team_key AND q.credited_franchise_key=m.away_team_key AND r.provenance_version=1 AND q.provenance_version=1 AND r.status='parsed' AND q.status='parsed' AND r.raw_archived_at IS NOT NULL AND q.raw_archived_at IS NOT NULL AND r.submitting_discord_id IS NOT NULL AND q.submitting_discord_id IS NOT NULL AND r.submitting_tmid_number>0 AND q.submitting_tmid_number>0 AND r.submitting_tmid_number<>q.submitting_tmid_number)
 AND NOT EXISTS(SELECT 1 FROM match_replay_submissions r WHERE r.league_id=m.league_id AND r.match_id=m.match_id AND (r.receipt_schedule_version IS NULL OR r.receipt_schedule_version<>m.schedule_version OR r.status<>'parsed' OR r.raw_archived_at IS NULL OR r.raw_object_key IS NULL))
 ) THEN RAISE(ABORT,'automatic_publication_conditions_changed') END;
END;
-- Original published rows remain immutable; P0-8 must append superseding results.
CREATE TRIGGER match_publication_no_update BEFORE UPDATE ON match_publications BEGIN SELECT RAISE(ABORT,'publication_immutable'); END;
CREATE TRIGGER match_publication_no_delete BEFORE DELETE ON match_publications BEGIN SELECT RAISE(ABORT,'publication_immutable'); END;
