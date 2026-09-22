CREATE TABLE IF NOT EXISTS scrim_side_assignments (
  scrim_id TEXT NOT NULL REFERENCES scrim_sessions(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('A', 'B')),
  policy_version TEXT NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scrim_id, player_id),
  FOREIGN KEY (scrim_id, player_id)
    REFERENCES scrim_participants(scrim_id, player_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS scrim_side_assignments_side_idx
  ON scrim_side_assignments (scrim_id, side, player_id);
