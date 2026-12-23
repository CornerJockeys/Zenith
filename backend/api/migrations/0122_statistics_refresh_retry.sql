-- Operational backoff only. Neither this table nor the statistics caches grant credit.
CREATE TABLE statistics_refresh_retries (
 league_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('projection','scrim')),
 source_key TEXT NOT NULL,source_version TEXT NOT NULL,
 attempts INTEGER NOT NULL CHECK(attempts>0),retry_after INTEGER NOT NULL CHECK(retry_after>0),
 PRIMARY KEY(league_id,kind,source_key)
);
