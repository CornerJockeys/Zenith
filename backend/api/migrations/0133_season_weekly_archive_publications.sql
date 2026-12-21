-- Separate observational weekly publication from EOS settlement. Immutable
-- per-file receipts let the worker resume a create-only repository delivery.
CREATE TABLE season_weekly_archive_publications(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,due_date TEXT NOT NULL,
 destination TEXT NOT NULL CHECK(length(destination) BETWEEN 1 AND 500),
 created_at INTEGER NOT NULL CHECK(created_at>0),
 status TEXT NOT NULL CHECK(status IN('pending','running','retry','failed','complete')),
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 5),
 next_attempt_at INTEGER NOT NULL CHECK(next_attempt_at>=0),
 lease_token TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
 manifest_sha256 TEXT,completed_at INTEGER,
 PRIMARY KEY(league_id,season_id,due_date),
 FOREIGN KEY(league_id,season_id,due_date) REFERENCES season_weekly_archive_periods(league_id,season_id,due_date),
 CHECK((status='running' AND lease_token IS NOT NULL AND lease_until>0) OR (status<>'running' AND lease_token IS NULL AND lease_until=0)),
 CHECK((status='complete' AND completed_at IS NOT NULL AND manifest_sha256 IS NOT NULL AND length(manifest_sha256)=64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*') OR (status<>'complete' AND completed_at IS NULL AND manifest_sha256 IS NULL))
);
CREATE TABLE season_weekly_archive_publication_files(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,due_date TEXT NOT NULL,scope_key TEXT NOT NULL,
 file_name TEXT NOT NULL CHECK(length(file_name) BETWEEN 1 AND 100 AND file_name NOT LIKE '%/%'),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 1000000),
 manifest_json TEXT CHECK(manifest_json IS NULL OR (json_valid(manifest_json) AND length(manifest_json)<=25000)),
 delivered_at INTEGER NOT NULL CHECK(delivered_at>0),
 PRIMARY KEY(league_id,season_id,due_date,scope_key,file_name),
 FOREIGN KEY(league_id,season_id,due_date) REFERENCES season_weekly_archive_publications(league_id,season_id,due_date),
 FOREIGN KEY(league_id,season_id,due_date,scope_key) REFERENCES season_weekly_archive_captures(league_id,season_id,due_date,scope_key),
 CHECK((file_name='manifest.json' AND manifest_json IS NOT NULL) OR (file_name<>'manifest.json' AND manifest_json IS NULL))
);
CREATE TRIGGER weekly_publication_insert_guard BEFORE INSERT ON season_weekly_archive_publications BEGIN
 SELECT CASE WHEN NEW.status<>'pending' OR NEW.failures<>0 OR NOT EXISTS(
 SELECT 1 FROM season_weekly_archive_periods p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date
 AND json_array_length(p.scopes_json)=(SELECT count(*) FROM season_weekly_archive_captures c WHERE c.league_id=p.league_id AND c.season_id=p.season_id AND c.due_date=p.due_date))
 THEN RAISE(ABORT,'weekly_publication_incomplete') END;
END;
CREATE TRIGGER weekly_publication_file_guard BEFORE INSERT ON season_weekly_archive_publication_files BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_weekly_archive_publications p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date AND p.status='running')
 OR (NEW.file_name='manifest.json' AND (
 json_extract(NEW.manifest_json,'$.scopeKey') IS NOT NEW.scope_key OR json_extract(NEW.manifest_json,'$.leagueId') IS NOT NEW.league_id
 OR json_extract(NEW.manifest_json,'$.seasonId') IS NOT NEW.season_id OR json_extract(NEW.manifest_json,'$.dueDate') IS NOT NEW.due_date
 OR json_type(NEW.manifest_json,'$.files') IS NOT 'array' OR json_array_length(NEW.manifest_json,'$.files') NOT BETWEEN 1 AND 10
 OR EXISTS(SELECT 1 FROM json_each(NEW.manifest_json,'$.files') f WHERE NOT EXISTS(
 SELECT 1 FROM season_weekly_archive_publication_files x WHERE x.league_id=NEW.league_id AND x.season_id=NEW.season_id AND x.due_date=NEW.due_date AND x.scope_key=NEW.scope_key
 AND x.file_name=json_extract(f.value,'$.name') AND x.sha256=json_extract(f.value,'$.sha256') AND x.byte_length=json_extract(f.value,'$.bytes')))
 OR (SELECT count(*) FROM season_weekly_archive_publication_files x WHERE x.league_id=NEW.league_id AND x.season_id=NEW.season_id AND x.due_date=NEW.due_date AND x.scope_key=NEW.scope_key)<>json_array_length(NEW.manifest_json,'$.files')
 ))
 THEN RAISE(ABORT,'weekly_publication_file_incomplete') END;
END;
CREATE TRIGGER weekly_publication_identity BEFORE UPDATE ON season_weekly_archive_publications BEGIN
 SELECT CASE WHEN OLD.status='complete' OR NEW.league_id IS NOT OLD.league_id OR NEW.season_id IS NOT OLD.season_id OR NEW.due_date IS NOT OLD.due_date
 OR NEW.destination IS NOT OLD.destination OR NEW.created_at IS NOT OLD.created_at
 OR (NEW.status='complete' AND (SELECT count(*) FROM season_weekly_archive_publication_files f WHERE f.league_id=NEW.league_id AND f.season_id=NEW.season_id AND f.due_date=NEW.due_date AND f.file_name='manifest.json')
 <> (SELECT json_array_length(scopes_json) FROM season_weekly_archive_periods p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.due_date=NEW.due_date))
 THEN RAISE(ABORT,'weekly_publication_conflict') END;
END;
CREATE TRIGGER weekly_publication_no_delete BEFORE DELETE ON season_weekly_archive_publications BEGIN SELECT RAISE(ABORT,'weekly_publication_immutable'); END;
CREATE TRIGGER weekly_publication_file_no_update BEFORE UPDATE ON season_weekly_archive_publication_files BEGIN SELECT RAISE(ABORT,'weekly_publication_immutable'); END;
CREATE TRIGGER weekly_publication_file_no_delete BEFORE DELETE ON season_weekly_archive_publication_files BEGIN SELECT RAISE(ABORT,'weekly_publication_immutable'); END;
