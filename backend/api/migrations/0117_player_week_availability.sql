-- Individual reports are advisory, not team consent. Calendar revisions
-- isolate time-window changes; one row per player/week avoids per-cell D1 writes.
CREATE TABLE player_week_availability (
  league_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  calendar_revision INTEGER NOT NULL CHECK(calendar_revision > 0),
  week_key TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  slots_json TEXT NOT NULL CHECK(json_valid(slots_json) AND json_type(slots_json)='array' AND length(slots_json)<=65536),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(league_id,season_id,calendar_revision,week_key,tmid_number),
  FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
  FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number)
);
