-- Each team explicitly submits a revision for an exact fixture/window.
-- Retain earlier revisions for audit; a newer one invalidates open overlap proposals.
CREATE TABLE match_team_availability (
 league_id TEXT NOT NULL,
 match_id TEXT NOT NULL,
 schedule_version INTEGER NOT NULL CHECK(schedule_version>=0),
 calendar_revision INTEGER NOT NULL CHECK(calendar_revision>0),
 team_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 window_starts_at INTEGER NOT NULL,
 window_ends_at INTEGER NOT NULL CHECK(window_ends_at>window_starts_at),
 slots_json TEXT NOT NULL CHECK(json_valid(slots_json) AND json_type(slots_json)='array' AND length(slots_json)<=65536),
 actor_tmid_number INTEGER NOT NULL,
 submitted_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version,calendar_revision,team_key,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER match_team_availability_immutable_update BEFORE UPDATE ON match_team_availability
BEGIN SELECT RAISE(ABORT,'team_availability_immutable'); END;
CREATE TRIGGER match_team_availability_immutable_delete BEFORE DELETE ON match_team_availability
BEGIN SELECT RAISE(ABORT,'team_availability_immutable'); END;
ALTER TABLE match_schedule_proposals ADD COLUMN availability_calendar_revision INTEGER CHECK(availability_calendar_revision>0);
ALTER TABLE match_schedule_proposals ADD COLUMN availability_home_revision INTEGER CHECK(availability_home_revision>0);
ALTER TABLE match_schedule_proposals ADD COLUMN availability_away_revision INTEGER CHECK(availability_away_revision>0);
CREATE UNIQUE INDEX idx_open_overlap_proposal ON match_schedule_proposals(
 league_id,match_id,base_schedule_version,availability_calendar_revision,availability_home_revision,availability_away_revision,proposed_start_at
) WHERE status='open' AND availability_calendar_revision IS NOT NULL;
