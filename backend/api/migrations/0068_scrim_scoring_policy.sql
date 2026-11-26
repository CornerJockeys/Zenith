-- Optional prospective scoring contract; existing immutable revisions stay unconfigured.
ALTER TABLE scrim_validity_policies ADD COLUMN scoring_json TEXT CHECK(scoring_json IS NULL OR (json_valid(scoring_json) AND json_type(scoring_json)='object'));
