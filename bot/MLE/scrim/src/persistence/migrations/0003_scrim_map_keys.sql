ALTER TABLE scrim_maps
  ADD COLUMN IF NOT EXISTS map_key TEXT;

CREATE INDEX IF NOT EXISTS scrim_maps_map_key_idx
  ON scrim_maps (map_key)
  WHERE map_key IS NOT NULL;
