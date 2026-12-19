-- Drafts are not matches and cannot be consumed by scheduling, intake or stats.
CREATE TABLE fixture_draft_revisions (
 league_id TEXT NOT NULL,draft_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
 status TEXT NOT NULL CHECK(status IN('draft','cancelled')),fields_json TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,draft_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE fixture_draft_publications (
 league_id TEXT NOT NULL,draft_id TEXT NOT NULL,revision INTEGER NOT NULL,match_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,draft_id),UNIQUE(league_id,match_id),
 FOREIGN KEY(league_id,draft_id,revision) REFERENCES fixture_draft_revisions(league_id,draft_id,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
ALTER TABLE matches ADD COLUMN manual_room_number TEXT;
CREATE TRIGGER fixture_draft_revision_guard BEFORE INSERT ON fixture_draft_revisions
BEGIN
 SELECT CASE WHEN NEW.revision<>COALESCE((SELECT MAX(revision) FROM fixture_draft_revisions WHERE league_id=NEW.league_id AND draft_id=NEW.draft_id),0)+1 THEN RAISE(ABORT,'draft_revision_conflict') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM fixture_draft_publications WHERE league_id=NEW.league_id AND draft_id=NEW.draft_id) OR EXISTS(SELECT 1 FROM fixture_draft_revisions WHERE league_id=NEW.league_id AND draft_id=NEW.draft_id AND status='cancelled') THEN RAISE(ABORT,'draft_closed') END;
END;
CREATE TRIGGER fixture_draft_publication_guard BEFORE INSERT ON fixture_draft_publications
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fixture_draft_revisions r WHERE r.league_id=NEW.league_id AND r.draft_id=NEW.draft_id AND r.revision=NEW.revision AND r.status='draft' AND r.revision=(SELECT MAX(x.revision) FROM fixture_draft_revisions x WHERE x.league_id=r.league_id AND x.draft_id=r.draft_id)) THEN RAISE(ABORT,'draft_revision_conflict') END;
END;
