-- Season-local rating policies and immutable per-player ledger.
-- No implicit policy, initialization, carryover or live scrim credit.
CREATE TABLE scrim_elo_policies(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
 effective_at INTEGER NOT NULL CHECK(effective_at>0),policy_json TEXT NOT NULL CHECK(json_valid(policy_json) AND json_type(policy_json)='object'),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0 AND effective_at>=recorded_at),
 PRIMARY KEY(league_id,season_id,revision),UNIQUE(league_id,season_id,effective_at),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE scrim_elo_ledger(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 sequence INTEGER NOT NULL CHECK(sequence>0),policy_revision INTEGER NOT NULL,
 entry_kind TEXT NOT NULL CHECK(entry_kind IN('seed','scrim')),
 effective_at INTEGER NOT NULL CHECK(effective_at>0),recorded_at INTEGER NOT NULL CHECK(recorded_at>=effective_at),
 prior_rating INTEGER,prior_rounds INTEGER,
 rating INTEGER NOT NULL CHECK(rating BETWEEN -1000000000 AND 1000000000),
 rounds_played INTEGER NOT NULL CHECK(rounds_played BETWEEN 0 AND 9007199254740991),
 provisional INTEGER NOT NULL CHECK(provisional IN(0,1)),
 source_scrim_id TEXT,source_result_sha256 TEXT CHECK(source_result_sha256 IS NULL OR length(source_result_sha256)=64),
 actor_tmid_number INTEGER,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 CHECK((entry_kind='seed' AND sequence=1 AND rounds_played=0 AND prior_rating IS NULL AND prior_rounds IS NULL AND source_scrim_id IS NULL AND source_result_sha256 IS NULL AND actor_tmid_number IS NOT NULL)
 OR (entry_kind='scrim' AND sequence>1 AND prior_rating IS NOT NULL AND prior_rounds IS NOT NULL AND prior_rounds>=0 AND rounds_played>prior_rounds AND source_scrim_id IS NOT NULL AND source_result_sha256 IS NOT NULL)),
 PRIMARY KEY(league_id,season_id,tmid_number,sequence),
 UNIQUE(league_id,season_id,tmid_number,source_scrim_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES scrim_elo_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,source_scrim_id) REFERENCES scrim_accepted_results(league_id,scrim_id)
);
CREATE INDEX scrim_elo_ledger_as_of ON scrim_elo_ledger(league_id,season_id,tmid_number,effective_at DESC,sequence DESC);
CREATE TRIGGER scrim_elo_policy_guard BEFORE INSERT ON scrim_elo_policies BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('planned','registration','active') AND (s.ends_at IS NULL OR NEW.effective_at<s.ends_at))
 OR NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.revision<>1+COALESCE((SELECT MAX(p.revision) FROM scrim_elo_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id),0)
 OR EXISTS(SELECT 1 FROM scrim_elo_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.effective_at>=NEW.effective_at)
 OR EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id AND l.effective_at>=NEW.effective_at)
 OR EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.policy='competitive' AND s.created_at>=NEW.effective_at)
 THEN RAISE(ABORT,'elo_policy_revision_conflict') END;
END;
CREATE TRIGGER scrim_elo_policy_no_update BEFORE UPDATE ON scrim_elo_policies BEGIN SELECT RAISE(ABORT,'elo_policy_immutable'); END;
CREATE TRIGGER scrim_elo_policy_no_delete BEFORE DELETE ON scrim_elo_policies BEGIN SELECT RAISE(ABORT,'elo_policy_immutable'); END;
CREATE TRIGGER scrim_elo_seed_guard BEFORE INSERT ON scrim_elo_ledger WHEN NEW.entry_kind='seed' BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_elo_policies p JOIN seasons s ON s.league_id=p.league_id AND s.season_id=p.season_id
 JOIN player_records r ON r.league_id=p.league_id AND r.tmid_number=NEW.tmid_number
 WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision
 AND p.effective_at<=NEW.effective_at AND p.revision=(SELECT MAX(x.revision) FROM scrim_elo_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.effective_at<=NEW.effective_at)
 AND s.status IN('registration','active') AND (s.ends_at IS NULL OR NEW.effective_at<s.ends_at)
 AND r.membership_status='active' AND NEW.effective_at=NEW.recorded_at
 AND json_type(p.policy_json,'$.initialRating')='integer' AND NEW.rating=json_extract(p.policy_json,'$.initialRating')
 AND json_type(p.policy_json,'$.provisionalRounds')='integer' AND NEW.provisional=(json_extract(p.policy_json,'$.provisionalRounds')>0)
 AND EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 ) OR EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id AND l.tmid_number=NEW.tmid_number)
 THEN RAISE(ABORT,'elo_seed_context_changed') END;
END;
-- Replaced only by the future atomic rating application guard.
CREATE TRIGGER scrim_elo_application_uncommissioned BEFORE INSERT ON scrim_elo_ledger WHEN NEW.entry_kind='scrim' BEGIN SELECT RAISE(ABORT,'scrim_elo_application_uncommissioned'); END;
CREATE TRIGGER scrim_elo_ledger_no_update BEFORE UPDATE ON scrim_elo_ledger BEGIN SELECT RAISE(ABORT,'elo_ledger_immutable'); END;
CREATE TRIGGER scrim_elo_ledger_no_delete BEFORE DELETE ON scrim_elo_ledger BEGIN SELECT RAISE(ABORT,'elo_ledger_immutable'); END;
