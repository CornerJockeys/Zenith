ALTER TABLE room_provisioning_plans
  ADD COLUMN IF NOT EXISTS join_link TEXT;
