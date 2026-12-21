-- Internal cumulative weekly snapshots. No publication or rating authority.
CREATE TABLE season_weekly_archive_periods(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,due_date TEXT NOT NULL CHECK(length(due_date)=10),
 schedule_json TEXT NOT NULL CHECK(json_valid(schedule_json) AND json_type(schedule_json)='object'),
 policy_revision INTEGER NOT NULL CHECK(policy_revision>0),
 scopes_json TEXT NOT NULL CHECK(json_valid(scopes_json) AND json_type(scopes_json)='array' AND json_array_length(scopes_json) BETWEEN 1 AND 25),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 PRIMARY KEY(league_id,season_id,due_date),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id)
);
CREATE TABLE season_weekly_archive_captures(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,due_date TEXT NOT NULL,scope_key TEXT NOT NULL,
 captured_at INTEGER NOT NULL CHECK(captured_at>0),
 object_key TEXT NOT NULL,sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 4000000),
 PRIMARY KEY(league_id,season_id,due_date,scope_key),
 FOREIGN KEY(league_id,season_id,due_date) REFERENCES season_weekly_archive_periods(league_id,season_id,due_date)
);
CREATE TRIGGER season_weekly_capture_guard BEFORE INSERT ON season_weekly_archive_captures BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_weekly_archive_periods p JOIN json_each(p.scopes_json) s
 WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date
 AND json_extract(s.value,'$.scopeKey')=NEW.scope_key AND NEW.captured_at>=p.created_at)
 THEN RAISE(ABORT,'weekly_archive_capture_scope_mismatch') END;
END;
CREATE TRIGGER season_weekly_period_immutable_update BEFORE UPDATE ON season_weekly_archive_periods BEGIN SELECT RAISE(ABORT,'weekly_archive_immutable'); END;
CREATE TRIGGER season_weekly_period_immutable_delete BEFORE DELETE ON season_weekly_archive_periods BEGIN SELECT RAISE(ABORT,'weekly_archive_immutable'); END;
CREATE TRIGGER season_weekly_capture_immutable_update BEFORE UPDATE ON season_weekly_archive_captures BEGIN SELECT RAISE(ABORT,'weekly_archive_immutable'); END;
CREATE TRIGGER season_weekly_capture_immutable_delete BEFORE DELETE ON season_weekly_archive_captures BEGIN SELECT RAISE(ABORT,'weekly_archive_immutable'); END;
