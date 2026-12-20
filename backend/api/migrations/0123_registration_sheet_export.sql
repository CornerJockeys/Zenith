-- Metadata + automatically redacted snapshot only. Never duplicate raw application answers.
-- row_id reserves an immutable position in a dedicated managed Google Sheets tab (row 1 is its header).
CREATE TABLE registration_sheet_exports (
 row_id INTEGER PRIMARY KEY AUTOINCREMENT,
 league_id TEXT NOT NULL,
 application_id TEXT NOT NULL UNIQUE REFERENCES applications(application_id),
 export_ref TEXT NOT NULL UNIQUE CHECK(length(export_ref)=32),
 status TEXT NOT NULL CHECK(status IN('submitted','under_review','changes_requested','accepted','declined','withdrawn')),
 snapshot_json TEXT CHECK(snapshot_json IS NULL OR json_valid(snapshot_json)),
 needs_capture INTEGER NOT NULL DEFAULT 1 CHECK(needs_capture IN(0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 delivered_revision INTEGER NOT NULL DEFAULT 0 CHECK(delivered_revision>=0 AND delivered_revision<=revision),
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 CHECK((lease_token IS NULL AND lease_until=0) OR (lease_token IS NOT NULL AND lease_until>0))
);
CREATE INDEX registration_sheet_exports_pending ON registration_sheet_exports(league_id,delivered_revision,revision,row_id);
INSERT INTO registration_sheet_exports(league_id,application_id,export_ref,status,needs_capture)
 SELECT league_id,application_id,lower(hex(randomblob(16))),status,
 CASE WHEN answers_json IS NOT NULL AND (status IN('submitted','under_review','accepted') OR status='declined' AND eligibility_hold_until IS NOT NULL) THEN 1 ELSE 0 END
 FROM applications WHERE season_id IS NOT NULL AND submitted_at IS NOT NULL AND status<>'draft';
CREATE TRIGGER registration_sheet_export_new AFTER INSERT ON applications
WHEN NEW.season_id IS NOT NULL AND NEW.submitted_at IS NOT NULL AND NEW.status<>'draft'
BEGIN
 INSERT INTO registration_sheet_exports(league_id,application_id,export_ref,status)
 VALUES(NEW.league_id,NEW.application_id,lower(hex(randomblob(16))),NEW.status);
END;
CREATE TRIGGER registration_sheet_export_submission AFTER UPDATE OF submitted_at,status ON applications
WHEN NEW.season_id IS NOT NULL AND NEW.submitted_at IS NOT NULL AND NEW.status IN('submitted','under_review')
 AND (OLD.submitted_at IS NOT NEW.submitted_at OR OLD.status NOT IN('submitted','under_review'))
BEGIN
 INSERT INTO registration_sheet_exports(league_id,application_id,export_ref,status)
 VALUES(NEW.league_id,NEW.application_id,lower(hex(randomblob(16))),NEW.status)
 ON CONFLICT(application_id) DO UPDATE SET status=excluded.status,
 snapshot_json=NULL,needs_capture=1,revision=registration_sheet_exports.revision+1;
END;
CREATE TRIGGER registration_sheet_export_status AFTER UPDATE OF status ON applications
WHEN OLD.status<>NEW.status AND NEW.status IN('changes_requested','accepted','declined','withdrawn')
BEGIN
 UPDATE registration_sheet_exports SET status=NEW.status,revision=revision+1,
 needs_capture=CASE WHEN NEW.status='withdrawn' OR NEW.status='declined' AND NEW.eligibility_hold_until IS NULL THEN 0 ELSE needs_capture END
 WHERE application_id=NEW.application_id AND league_id=NEW.league_id;
END;
-- Mirror the existing sensitive-data purge, including redacted snapshots; no indefinite retention of minor responses.
CREATE TRIGGER registration_sheet_export_purge AFTER UPDATE OF answers_json,age_years,question_schema_json ON applications
WHEN NEW.answers_json IS NULL AND NEW.age_years IS NULL AND NEW.question_schema_json IS NULL
 AND (OLD.answers_json IS NOT NULL OR OLD.age_years IS NOT NULL OR OLD.question_schema_json IS NOT NULL)
BEGIN
 UPDATE registration_sheet_exports SET snapshot_json=NULL,needs_capture=0,revision=revision+1
 WHERE application_id=NEW.application_id AND league_id=NEW.league_id;
END;
