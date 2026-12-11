-- Durable cursors allow bounded periodic reconciliation without restarting each scan.
CREATE TABLE registration_reconciliation_progress (
 league_id TEXT NOT NULL,
 task TEXT NOT NULL CHECK(task IN('discover','known','registered')),
 cursor TEXT NOT NULL DEFAULT '0',
 next_run_at INTEGER NOT NULL DEFAULT 0,
 lease_until INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,
 last_completed_at INTEGER,
 last_error TEXT,
 PRIMARY KEY(league_id,task)
);
