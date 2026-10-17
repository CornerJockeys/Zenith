-- Parsed results are derived evidence, not raw replay storage.
CREATE TABLE IF NOT EXISTS match_replay_parsed (
  submission_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  parsed_json TEXT NOT NULL,
  parsed_at INTEGER NOT NULL,
  FOREIGN KEY(submission_id) REFERENCES match_replay_submissions(submission_id),
  FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
CREATE TABLE IF NOT EXISTS match_publications (
  publication_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  verification_case_id TEXT NOT NULL,
  verification_revision INTEGER NOT NULL,
  config_version TEXT NOT NULL,
  result_json TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  UNIQUE(league_id,match_id),
  FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
  FOREIGN KEY(verification_case_id) REFERENCES match_verification_cases(case_id)
);
