-- One durable verification case per league match; all findings remain grouped.
CREATE TABLE IF NOT EXISTS match_verification_cases (
  case_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('blocked','review','pass')),
  config_version TEXT,
  findings_json TEXT NOT NULL,
  reconciliation_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  staff_inbox_item_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(league_id,match_id),
  FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
  FOREIGN KEY(staff_inbox_item_id) REFERENCES staff_inbox_items(item_id)
);
CREATE INDEX IF NOT EXISTS idx_match_verification_cases_status
 ON match_verification_cases(league_id,status,updated_at);
