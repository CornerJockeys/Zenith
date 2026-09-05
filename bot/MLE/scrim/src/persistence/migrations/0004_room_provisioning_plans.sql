CREATE TABLE IF NOT EXISTS room_provisioning_plans (
  plan_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('planned', 'provisioning', 'ready', 'active', 'completed', 'deactivated', 'failed', 'fallback')
  ),
  plan_json JSONB NOT NULL,
  provider TEXT,
  provider_api_room_id TEXT,
  provider_internal_room_id TEXT,
  join_link TEXT,
  room_password TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS room_provisioning_plans_aggregate_idx
  ON room_provisioning_plans (aggregate_id);

CREATE INDEX IF NOT EXISTS room_provisioning_plans_status_idx
  ON room_provisioning_plans (status);
