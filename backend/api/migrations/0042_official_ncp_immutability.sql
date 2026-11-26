-- Processed NCP sources and their bilateral decision evidence are original official records.
-- Future corrections must append superseding events rather than editing these originals.
CREATE TRIGGER official_ncp_outcome_no_update BEFORE UPDATE ON match_outcome_events WHEN OLD.outcome_type='ncp'
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_outcome_no_delete BEFORE DELETE ON match_outcome_events WHEN OLD.outcome_type='ncp'
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_case_no_update BEFORE UPDATE ON match_ncp_cases
 WHEN EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=OLD.league_id AND o.match_id=OLD.match_id AND o.source_id=OLD.case_id AND o.outcome_type='ncp')
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_case_no_delete BEFORE DELETE ON match_ncp_cases
 WHEN EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=OLD.league_id AND o.match_id=OLD.match_id AND o.source_id=OLD.case_id AND o.outcome_type='ncp')
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_vote_no_update BEFORE UPDATE ON match_ncp_votes
 WHEN EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=OLD.league_id AND o.source_id=OLD.case_id AND o.outcome_type='ncp')
 OR EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=NEW.league_id AND o.source_id=NEW.case_id AND o.outcome_type='ncp')
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_vote_no_delete BEFORE DELETE ON match_ncp_votes
 WHEN EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=OLD.league_id AND o.source_id=OLD.case_id AND o.outcome_type='ncp')
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
CREATE TRIGGER official_ncp_vote_no_insert BEFORE INSERT ON match_ncp_votes
 WHEN EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=NEW.league_id AND o.source_id=NEW.case_id AND o.outcome_type='ncp')
 BEGIN SELECT RAISE(ABORT,'official_ncp_immutable'); END;
