ALTER TABLE match_schedule_acknowledgements ADD COLUMN authority TEXT NOT NULL DEFAULT 'legacy' CHECK(authority IN ('legacy','franchise','administrator'));
