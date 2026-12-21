-- Retry queue for a stored finalized EOS archive; never creates or modifies a closing record.
CREATE TABLE season_archive_requests(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL,
 requested_by_tmid_number INTEGER NOT NULL,last_requested_by_tmid_number INTEGER NOT NULL,
 requested_at INTEGER NOT NULL CHECK(requested_at>0),last_requested_at INTEGER NOT NULL CHECK(last_requested_at>=requested_at),
 status TEXT NOT NULL CHECK(status IN('pending','running','retry','failed','complete')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at INTEGER NOT NULL CHECK(next_attempt_at>=0),
 lease_token TEXT,lease_until INTEGER NOT NULL DEFAULT 0 CHECK(lease_until>=0),
 completed_at INTEGER,
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,revision) REFERENCES season_closing_records(league_id,season_id,revision),
 FOREIGN KEY(league_id,requested_by_tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,last_requested_by_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK((status='running' AND lease_token IS NOT NULL AND lease_until>0) OR (status<>'running' AND lease_token IS NULL AND lease_until=0)),
 CHECK((status='complete' AND completed_at IS NOT NULL) OR (status<>'complete' AND completed_at IS NULL))
);
CREATE INDEX season_archive_requests_due ON season_archive_requests(league_id,status,next_attempt_at,lease_until);
CREATE TRIGGER season_archive_request_guard BEFORE INSERT ON season_archive_requests BEGIN
 SELECT CASE WHEN NEW.status<>'pending' OR NEW.attempts<>0 OR NOT EXISTS(
 SELECT 1 FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number
 JOIN season_closing_records c ON c.league_id=a.league_id AND c.season_id=NEW.season_id AND c.revision=NEW.revision
 WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.requested_by_tmid_number AND a.status='active' AND p.membership_status='active'
 AND NEW.last_requested_by_tmid_number=NEW.requested_by_tmid_number AND NEW.requested_at>=c.finalized_at)
 THEN RAISE(ABORT,'season_archive_request_denied') END;
END;
CREATE TRIGGER season_archive_request_identity BEFORE UPDATE ON season_archive_requests BEGIN
 SELECT CASE WHEN OLD.status='complete' OR NEW.league_id IS NOT OLD.league_id OR NEW.season_id IS NOT OLD.season_id
 OR NEW.revision IS NOT OLD.revision OR NEW.requested_by_tmid_number IS NOT OLD.requested_by_tmid_number OR NEW.requested_at IS NOT OLD.requested_at
 OR (NEW.status='complete' AND NOT EXISTS(SELECT 1 FROM season_archive_deliveries d JOIN season_archive_deliveries g
 ON d.league_id=g.league_id AND d.season_id=g.season_id AND d.revision=g.revision AND d.manifest_sha256=g.manifest_sha256
 WHERE d.league_id=NEW.league_id AND d.season_id=NEW.season_id AND d.revision=NEW.revision AND d.destination='r2' AND g.destination='github'))
 OR ((NEW.last_requested_at IS NOT OLD.last_requested_at OR NEW.last_requested_by_tmid_number IS NOT OLD.last_requested_by_tmid_number OR NEW.attempts<OLD.attempts)
 AND (OLD.status<>'failed' OR NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.last_requested_at<OLD.last_requested_at OR NOT EXISTS(
 SELECT 1 FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.last_requested_by_tmid_number AND a.status='active' AND p.membership_status='active')))
 THEN RAISE(ABORT,'season_archive_request_conflict') END;
END;
CREATE TRIGGER season_archive_request_no_delete BEFORE DELETE ON season_archive_requests BEGIN SELECT RAISE(ABORT,'season_archive_request_immutable'); END;
