-- Salary evidence becomes a verification input; generation protects the CAS.
CREATE TRIGGER salary_snapshot_verification_generation AFTER INSERT ON weekly_salary_snapshots BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1
 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status IN('scheduled','played')
 AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id)
 AND EXISTS(SELECT 1 FROM season_competition_policies p,json_each(p.policy_json,'$.salaryCap.divisions') d
 WHERE p.league_id=matches.league_id AND p.season_id=matches.season_id
 AND p.revision=(SELECT revision FROM season_competition_policies WHERE league_id=matches.league_id AND season_id=matches.season_id AND effective_at<=matches.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 AND d.key=matches.division AND json_extract(d.value,'$.matchWeekBasis') IN('fixture_week','scheduled_week'));
END;
CREATE TRIGGER salary_calendar_verification_generation AFTER INSERT ON season_calendar_revisions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER salary_calendar_no_update BEFORE UPDATE ON season_calendar_revisions BEGIN SELECT RAISE(ABORT,'calendar_revision_immutable'); END;
CREATE TRIGGER salary_calendar_no_delete BEFORE DELETE ON season_calendar_revisions BEGIN SELECT RAISE(ABORT,'calendar_revision_immutable'); END;
CREATE TRIGGER salary_fixture_publication_no_update BEFORE UPDATE ON season_fixture_publications BEGIN SELECT RAISE(ABORT,'fixture_publication_immutable'); END;
CREATE TRIGGER salary_fixture_publication_no_delete BEFORE DELETE ON season_fixture_publications BEGIN SELECT RAISE(ABORT,'fixture_publication_immutable'); END;
