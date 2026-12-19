-- Withdrawal preserves original official outcome and keeps fixture unresolved.
CREATE TABLE ncp_withdrawal_proposals(
 proposal_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,match_id TEXT NOT NULL,event_id INTEGER NOT NULL,source_id TEXT NOT NULL,
 hold_revision INTEGER NOT NULL,expected_generation INTEGER NOT NULL,source_context TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL,
 UNIQUE(league_id,match_id,hold_revision),FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE ncp_withdrawal_votes(
 proposal_id TEXT NOT NULL,league_id TEXT NOT NULL,team_key TEXT NOT NULL,actor_tmid_number INTEGER NOT NULL,
 response TEXT NOT NULL CHECK(response IN('accepted','rejected')),recorded_at INTEGER NOT NULL,
 PRIMARY KEY(proposal_id,team_key),UNIQUE(proposal_id,actor_tmid_number),
 FOREIGN KEY(proposal_id) REFERENCES ncp_withdrawal_proposals(proposal_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE ncp_withdrawal_decisions(
 proposal_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,match_id TEXT NOT NULL,event_id INTEGER NOT NULL,source_id TEXT NOT NULL,
 hold_revision INTEGER NOT NULL,expected_generation INTEGER NOT NULL,home_actor INTEGER NOT NULL,away_actor INTEGER NOT NULL CHECK(home_actor<>away_actor),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL,
 UNIQUE(league_id,match_id),FOREIGN KEY(proposal_id) REFERENCES ncp_withdrawal_proposals(proposal_id),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER ncp_withdrawal_proposal_guard BEFORE INSERT ON ncp_withdrawal_proposals BEGIN
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h JOIN competition_correction_context c ON c.league_id=h.league_id AND c.target_kind=h.target_kind AND c.target_id=h.target_id WHERE h.league_id=NEW.league_id AND h.target_kind='match' AND h.target_id=NEW.match_id AND h.revision=NEW.hold_revision AND c.source_context=NEW.source_context)
 OR NOT EXISTS(SELECT 1 FROM league_competition_events e JOIN match_outcome_events o ON o.league_id=e.league_id AND o.match_id=e.match_id AND o.source_id=e.source_id JOIN match_ncp_cases n ON n.league_id=e.league_id AND n.case_id=e.source_id AND n.match_id=e.match_id WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.match_id=NEW.match_id AND e.source_id=NEW.source_id AND e.source_kind='ncp' AND e.scope_origin='at_source' AND o.outcome_type='ncp' AND n.status='processed' AND (SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1)
 OR EXISTS(SELECT 1 FROM ncp_withdrawal_decisions d WHERE d.league_id=NEW.league_id AND d.match_id=NEW.match_id)
 THEN RAISE(ABORT,'ncp_withdrawal_context_changed') END;
END;
CREATE TRIGGER ncp_withdrawal_vote_guard BEFORE INSERT ON ncp_withdrawal_votes BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ncp_withdrawal_proposals p JOIN league_competition_events e ON e.event_id=p.event_id JOIN current_competition_correction_holds h ON h.league_id=p.league_id AND h.target_kind='match' AND h.target_id=p.match_id AND h.revision=p.hold_revision JOIN competition_correction_context c ON c.league_id=h.league_id AND c.target_kind=h.target_kind AND c.target_id=h.target_id
 WHERE p.proposal_id=NEW.proposal_id AND p.league_id=NEW.league_id AND c.source_context=p.source_context AND NEW.team_key IN(e.home_team_key,e.away_team_key) AND NEW.recorded_at>=p.recorded_at
 AND NOT EXISTS(SELECT 1 FROM ncp_withdrawal_decisions d WHERE d.proposal_id=p.proposal_id)
 AND NOT EXISTS(SELECT 1 FROM ncp_withdrawal_votes v WHERE v.proposal_id=p.proposal_id AND v.response='rejected')
 AND EXISTS(SELECT 1 FROM franchise_staff_assignments a WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.team_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND a.starts_at<=NEW.recorded_at AND (a.ends_at IS NULL OR a.ends_at>NEW.recorded_at)))
 THEN RAISE(ABORT,'ncp_withdrawal_context_changed') END;
END;
CREATE TRIGGER ncp_withdrawal_decision_guard BEFORE INSERT ON ncp_withdrawal_decisions BEGIN
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NOT EXISTS(SELECT 1 FROM ncp_withdrawal_proposals p JOIN league_competition_events e ON e.event_id=p.event_id JOIN current_competition_correction_holds h ON h.league_id=p.league_id AND h.target_kind='match' AND h.target_id=p.match_id AND h.revision=p.hold_revision JOIN competition_correction_context c ON c.league_id=h.league_id AND c.target_kind=h.target_kind AND c.target_id=h.target_id
 JOIN ncp_withdrawal_votes a ON a.proposal_id=p.proposal_id AND a.team_key=e.home_team_key AND a.actor_tmid_number=NEW.home_actor AND a.response='accepted'
 JOIN ncp_withdrawal_votes b ON b.proposal_id=p.proposal_id AND b.team_key=e.away_team_key AND b.actor_tmid_number=NEW.away_actor AND b.response='accepted'
 WHERE p.proposal_id=NEW.proposal_id AND p.league_id=NEW.league_id AND p.match_id=NEW.match_id AND p.event_id=NEW.event_id AND p.source_id=NEW.source_id AND p.hold_revision=NEW.hold_revision AND c.source_context=p.source_context AND NEW.recorded_at>=a.recorded_at AND NEW.recorded_at>=b.recorded_at)
 THEN RAISE(ABORT,'ncp_withdrawal_context_changed') END;
END;
CREATE TRIGGER ncp_withdrawal_reaffirm_guard BEFORE INSERT ON competition_correction_reviews WHEN NEW.target_kind='match' AND NEW.action='reaffirm' AND EXISTS(SELECT 1 FROM ncp_withdrawal_decisions d WHERE d.league_id=NEW.league_id AND d.match_id=NEW.target_id) BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_finalized'); END;
CREATE TRIGGER ncp_withdrawal_proposals_generation AFTER INSERT ON ncp_withdrawal_proposals BEGIN INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1; END;
CREATE TRIGGER ncp_withdrawal_proposals_no_update BEFORE UPDATE ON ncp_withdrawal_proposals BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
CREATE TRIGGER ncp_withdrawal_proposals_no_delete BEFORE DELETE ON ncp_withdrawal_proposals BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
CREATE TRIGGER ncp_withdrawal_votes_generation AFTER INSERT ON ncp_withdrawal_votes BEGIN INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1; END;
CREATE TRIGGER ncp_withdrawal_votes_no_update BEFORE UPDATE ON ncp_withdrawal_votes BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
CREATE TRIGGER ncp_withdrawal_votes_no_delete BEFORE DELETE ON ncp_withdrawal_votes BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
CREATE TRIGGER ncp_withdrawal_decisions_generation AFTER INSERT ON ncp_withdrawal_decisions BEGIN INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1; END;
CREATE TRIGGER ncp_withdrawal_decisions_no_update BEFORE UPDATE ON ncp_withdrawal_decisions BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
CREATE TRIGGER ncp_withdrawal_decisions_no_delete BEFORE DELETE ON ncp_withdrawal_decisions BEGIN SELECT RAISE(ABORT,'ncp_withdrawal_immutable'); END;
