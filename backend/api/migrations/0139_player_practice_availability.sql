-- Recurring practice availability is independent of season calendars and fixture weeks.
CREATE TABLE player_practice_availability (
 league_id TEXT NOT NULL,
 tmid_number INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision > 0),
 slots_json TEXT NOT NULL CHECK(json_valid(slots_json) AND json_type(slots_json)='array' AND length(slots_json)<=8192),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,tmid_number),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number)
);
