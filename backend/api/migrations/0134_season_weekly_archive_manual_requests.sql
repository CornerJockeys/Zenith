-- Signed Discord request audit; a single statement queues/retries a complete
-- captured week. A duplicated interaction cannot reset a subsequent failure.
CREATE TABLE season_weekly_archive_manual_requests(
 league_id TEXT NOT NULL,request_id TEXT NOT NULL CHECK(length(request_id) BETWEEN 5 AND 32 AND request_id NOT GLOB '*[^0-9]*'),
 season_id TEXT NOT NULL,due_date TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,requested_at INTEGER NOT NULL CHECK(requested_at>0),
 destination TEXT NOT NULL CHECK(length(destination) BETWEEN 1 AND 500),
 prior_status TEXT NOT NULL CHECK(prior_status IN('not_started','pending','running','retry','failed','complete')),
 PRIMARY KEY(league_id,request_id),
 FOREIGN KEY(league_id,season_id,due_date) REFERENCES season_weekly_archive_periods(league_id,season_id,due_date),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER weekly_manual_request_guard BEFORE INSERT ON season_weekly_archive_manual_requests BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number
 WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND p.membership_status='active')
 THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_weekly_archive_periods p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date
 AND NEW.requested_at>=p.created_at AND json_array_length(p.scopes_json)=(SELECT count(*) FROM season_weekly_archive_captures c WHERE c.league_id=p.league_id AND c.season_id=p.season_id AND c.due_date=p.due_date))
 THEN RAISE(ABORT,'weekly_publication_incomplete') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_weekly_archive_publications p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date AND p.destination<>NEW.destination)
 THEN RAISE(ABORT,'weekly_publication_destination_conflict') END;
 SELECT CASE WHEN NEW.prior_status<>COALESCE((SELECT p.status FROM season_weekly_archive_publications p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date),'not_started')
 THEN RAISE(ABORT,'weekly_publication_request_conflict') END;
END;
CREATE TRIGGER weekly_manual_request_queue AFTER INSERT ON season_weekly_archive_manual_requests BEGIN
 INSERT INTO season_weekly_archive_publications(league_id,season_id,due_date,destination,created_at,status,next_attempt_at)
 SELECT NEW.league_id,NEW.season_id,NEW.due_date,NEW.destination,NEW.requested_at,'pending',NEW.requested_at WHERE NEW.prior_status='not_started';
 UPDATE season_weekly_archive_publications SET status='pending',failures=0,next_attempt_at=NEW.requested_at
 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND due_date=NEW.due_date AND status='failed' AND NEW.prior_status='failed';
END;
CREATE TRIGGER weekly_publication_failed_retry_guard BEFORE UPDATE ON season_weekly_archive_publications WHEN OLD.status='failed' BEGIN
 SELECT CASE WHEN NEW.status<>'pending' OR NEW.failures<>0 OR NOT EXISTS(
 SELECT 1 FROM season_weekly_archive_manual_requests r WHERE r.league_id=OLD.league_id AND r.season_id=OLD.season_id AND r.due_date=OLD.due_date
 AND r.prior_status='failed' AND r.requested_at=NEW.next_attempt_at AND r.destination=OLD.destination)
 THEN RAISE(ABORT,'weekly_publication_manual_retry_required') END;
END;
CREATE TRIGGER weekly_manual_request_no_update BEFORE UPDATE ON season_weekly_archive_manual_requests BEGIN SELECT RAISE(ABORT,'weekly_publication_request_immutable'); END;
CREATE TRIGGER weekly_manual_request_no_delete BEFORE DELETE ON season_weekly_archive_manual_requests BEGIN SELECT RAISE(ABORT,'weekly_publication_request_immutable'); END;
