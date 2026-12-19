-- Reviewed observational statistics; never an economy source.
CREATE TABLE scrim_statistics_cache(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 evidence_revision INTEGER NOT NULL,review_revision INTEGER NOT NULL,
 players_json TEXT NOT NULL CHECK(json_valid(players_json) AND json_type(players_json)='array' AND json_array_length(players_json) BETWEEN 2 AND 64),
 cached_at INTEGER NOT NULL,PRIMARY KEY(league_id,scrim_id,result_sha256),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id)
);
CREATE INDEX scrim_statistics_session_scope ON scrim_intake_sessions(league_id,season_id,policy,closed_at,queue_key);
CREATE VIEW current_scrim_statistics_sources AS
 SELECT s.league_id,s.scrim_id,s.season_id,s.queue_key,s.policy,s.closed_at,s.evidence_revision,
 COALESCE(z.revision,0) AS review_revision,
 CASE WHEN z.revision IS NOT NULL THEN z.result_sha256 ELSE c.result_sha256 END AS result_sha256,p.plan_sha256
 FROM scrim_intake_sessions s
 JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
 LEFT JOIN scrim_scoring_reviews c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id
 WHERE s.policy IN('competitive','casual') AND s.status='closed' AND s.closed_at IS NOT NULL
 AND (CASE WHEN z.revision IS NOT NULL THEN z.review_kind='scoring' AND z.evidence_revision=s.evidence_revision AND z.plan_sha256=p.plan_sha256 ELSE c.evidence_revision=s.evidence_revision AND c.plan_sha256=p.plan_sha256 END)
 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM scrim_accepted_results a WHERE a.league_id=s.league_id AND a.scrim_id=s.scrim_id);
CREATE TRIGGER scrim_statistics_cache_guard BEFORE INSERT ON scrim_statistics_cache BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM current_scrim_statistics_sources s WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.result_sha256=NEW.result_sha256 AND s.evidence_revision=NEW.evidence_revision AND s.review_revision=NEW.review_revision)
 THEN RAISE(ABORT,'scrim_statistics_source_changed') END;
END;
CREATE TRIGGER scrim_statistics_cache_no_update BEFORE UPDATE ON scrim_statistics_cache BEGIN SELECT RAISE(ABORT,'scrim_statistics_cache_immutable'); END;
