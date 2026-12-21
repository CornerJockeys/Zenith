-- Staged EOS records. The match ledger and authoritative acceptance are not ready.
-- An unconditional SQL lock prevents even a mistakenly connected writer from settling.
CREATE TABLE season_closing_records(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision=1),
 cutoff_at INTEGER NOT NULL CHECK(cutoff_at>0),source_generation INTEGER NOT NULL CHECK(source_generation>=0),
 input_json TEXT NOT NULL CHECK(json_valid(input_json) AND json_type(input_json)='object' AND length(input_json)<=500000),
 input_sha256 TEXT NOT NULL CHECK(length(input_sha256)=64 AND input_sha256 NOT GLOB '*[^0-9a-f]*'),
 settlement_json TEXT NOT NULL CHECK(json_valid(settlement_json) AND json_type(settlement_json)='object' AND length(settlement_json)<=1000000),
 settlement_sha256 TEXT NOT NULL CHECK(length(settlement_sha256)=64 AND settlement_sha256 NOT GLOB '*[^0-9a-f]*'),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 finalized_at INTEGER NOT NULL CHECK(finalized_at>=cutoff_at),
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER season_closing_uncommissioned BEFORE INSERT ON season_closing_records BEGIN
 SELECT RAISE(ABORT,'season_closing_uncommissioned');
END;
-- These checks are necessary, NOT sufficient: canonical match stream verification,
-- complete evidence and source acceptance must be added before removing the lock.
CREATE TRIGGER season_closing_context_guard BEFORE INSERT ON season_closing_records BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons z JOIN league_admins a ON a.league_id=z.league_id
 WHERE z.league_id=NEW.league_id AND z.season_id=NEW.season_id AND z.status='closed' AND z.ends_at=NEW.cutoff_at
 AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.source_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 OR EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 OR EXISTS(SELECT 1 FROM season_registrations r WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.status='active'
 AND NOT EXISTS(SELECT 1 FROM season_rating_seeds s WHERE s.league_id=r.league_id AND s.season_id=r.season_id AND s.tmid_number=r.tmid_number))
 OR EXISTS(SELECT 1 FROM matches m WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.status<>'cancelled'
 AND (SELECT count(*) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)<>1)
 OR EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.policy='competitive' AND s.status<>'cancelled'
 AND NOT EXISTS(SELECT 1 FROM season_ffa_rating_applications a WHERE a.league_id=s.league_id AND a.season_id=s.season_id AND a.scrim_id=s.scrim_id))
 OR json_extract(NEW.input_json,'$.leagueId') IS NOT NEW.league_id OR json_extract(NEW.input_json,'$.seasonId') IS NOT NEW.season_id
 OR json_extract(NEW.input_json,'$.cutoffAt') IS NOT NEW.cutoff_at
 OR json_extract(NEW.input_json,'$.coverage.scrims') IS NOT 'complete' OR json_extract(NEW.input_json,'$.coverage.matches') IS NOT 'complete'
 OR json_extract(NEW.settlement_json,'$.schema') IS NOT 'zenith.season-settlement-preview.v1'
 OR json_extract(NEW.settlement_json,'$.leagueId') IS NOT NEW.league_id OR json_extract(NEW.settlement_json,'$.seasonId') IS NOT NEW.season_id
 OR json_extract(NEW.settlement_json,'$.cutoffAt') IS NOT NEW.cutoff_at OR json_extract(NEW.settlement_json,'$.status') IS NOT 'calculated'
 OR json_type(NEW.input_json,'$.players') IS NOT 'array' OR json_type(NEW.settlement_json,'$.rows') IS NOT 'array'
 OR json_array_length(NEW.input_json,'$.players') NOT BETWEEN 1 AND 1000
 OR json_array_length(NEW.settlement_json,'$.rows')<>json_array_length(NEW.input_json,'$.players')
 OR json_array_length(NEW.input_json,'$.players')<>(SELECT count(*) FROM season_rating_seeds s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id)
 OR (SELECT count(DISTINCT json_extract(j.value,'$.tmidNumber')) FROM json_each(NEW.input_json,'$.players') j)<>json_array_length(NEW.input_json,'$.players')
 OR EXISTS(SELECT 1 FROM json_each(NEW.input_json,'$.players') j WHERE NOT EXISTS(
 SELECT 1 FROM season_rating_seeds s JOIN current_season_ffa_rating f ON f.league_id=s.league_id AND f.season_id=s.season_id AND f.tmid_number=s.tmid_number
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND s.rating=json_extract(j.value,'$.openingRating') AND f.rating=json_extract(j.value,'$.scrims.rating') AND f.scrims_played=json_extract(j.value,'$.scrims.samples')
 AND f.effective_at<NEW.cutoff_at))
 THEN RAISE(ABORT,'season_closing_context_changed') END;
END;
CREATE TRIGGER season_closing_no_update BEFORE UPDATE ON season_closing_records BEGIN SELECT RAISE(ABORT,'season_closing_immutable'); END;
CREATE TRIGGER season_closing_no_delete BEFORE DELETE ON season_closing_records BEGIN SELECT RAISE(ABORT,'season_closing_immutable'); END;

-- Delivery receipts do not grant rating, replay settlement, or modify salary.
CREATE TABLE season_archive_deliveries(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL,
 destination TEXT NOT NULL CHECK(destination IN('r2','github')),
 location TEXT NOT NULL CHECK(length(location) BETWEEN 1 AND 500),
 manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 delivered_at INTEGER NOT NULL CHECK(delivered_at>0),
 PRIMARY KEY(league_id,season_id,revision,destination),
 FOREIGN KEY(league_id,season_id,revision) REFERENCES season_closing_records(league_id,season_id,revision)
);
CREATE TRIGGER season_archive_delivery_guard BEFORE INSERT ON season_archive_deliveries BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_closing_records c JOIN seasons s ON s.league_id=c.league_id AND s.season_id=c.season_id
 WHERE c.league_id=NEW.league_id AND c.season_id=NEW.season_id AND c.revision=NEW.revision AND c.finalized_at<=NEW.delivered_at
 AND s.status IN('closed','archived') AND s.ends_at=c.cutoff_at
 AND c.source_generation=COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=c.league_id),0))
 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 OR EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 OR (NEW.destination='github' AND NOT EXISTS(SELECT 1 FROM season_archive_deliveries d WHERE d.league_id=NEW.league_id AND d.season_id=NEW.season_id AND d.revision=NEW.revision AND d.destination='r2' AND d.manifest_sha256=NEW.manifest_sha256))
 THEN RAISE(ABORT,'season_archive_context_changed') END;
END;
CREATE TRIGGER season_archive_delivery_no_update BEFORE UPDATE ON season_archive_deliveries BEGIN SELECT RAISE(ABORT,'season_archive_immutable'); END;
CREATE TRIGGER season_archive_delivery_no_delete BEFORE DELETE ON season_archive_deliveries BEGIN SELECT RAISE(ABORT,'season_archive_immutable'); END;
