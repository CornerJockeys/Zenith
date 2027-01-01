-- Optional operator-maintained room map lists. These do not approve maps.
ALTER TABLE scrim_room_pool ADD COLUMN maps_json TEXT
 CHECK(maps_json IS NULL OR CASE WHEN json_valid(maps_json) THEN json_type(maps_json)='array' AND json_array_length(maps_json)=3 ELSE 0 END);
CREATE TABLE scrim_room_map_snapshots(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,maps_json TEXT NOT NULL
  CHECK(CASE WHEN json_valid(maps_json) THEN json_type(maps_json)='array' AND json_array_length(maps_json)=3 ELSE 0 END),
 recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_manual_room_contexts(league_id,scrim_id)
);
-- Existing assignments have no snapshot and must remain unknown.
CREATE TRIGGER scrim_room_map_snapshot_capture AFTER INSERT ON scrim_manual_room_contexts
 BEGIN
 INSERT INTO scrim_room_map_snapshots(league_id,scrim_id,maps_json,recorded_at)
 SELECT NEW.league_id,NEW.scrim_id,p.maps_json,NEW.recorded_at FROM scrim_room_pool p
 WHERE p.league_id=NEW.league_id AND p.server_login=NEW.server_login AND p.maps_json IS NOT NULL;
 END;
CREATE TRIGGER scrim_room_map_snapshot_no_update BEFORE UPDATE ON scrim_room_map_snapshots
 BEGIN SELECT RAISE(ABORT,'scrim_room_map_snapshot_immutable'); END;
CREATE TRIGGER scrim_room_map_snapshot_no_delete BEFORE DELETE ON scrim_room_map_snapshots
 BEGIN SELECT RAISE(ABORT,'scrim_room_map_snapshot_immutable'); END;
