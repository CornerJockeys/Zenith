-- Derived synchronization state only; never an authority for eligibility.
CREATE TABLE registered_role_sync_state (
 league_id TEXT NOT NULL,
 tmid_number INTEGER NOT NULL,
 discord_user_id TEXT NOT NULL,
 role_id TEXT,
 desired INTEGER CHECK(desired IN(0,1)),
 observed INTEGER CHECK(observed IN(0,1)),
 status TEXT NOT NULL CHECK(status IN('pending','matched','failed','deferred')),
 last_verified_at INTEGER,
 last_attempt_at INTEGER NOT NULL,
 failure_count INTEGER NOT NULL DEFAULT 0 CHECK(failure_count>=0),
 next_retry_at INTEGER,
 last_error TEXT,
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(league_id,tmid_number),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE INDEX registered_role_sync_due ON registered_role_sync_state(league_id,next_retry_at) WHERE status IN('pending','failed');
