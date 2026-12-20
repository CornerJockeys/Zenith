-- Isolated configuration revisions share the validity policy revision.
CREATE TABLE scrim_ffa_config_revisions(
 league_id TEXT NOT NULL, season_id TEXT NOT NULL CHECK(season_id='sandbox-weekend'),
 queue_key TEXT NOT NULL CHECK(queue_key='development'), policy TEXT NOT NULL CHECK(policy='development'),
 revision INTEGER NOT NULL, maps_json TEXT NOT NULL CHECK(json_valid(maps_json) AND json_type(maps_json)='array'),
 PRIMARY KEY(league_id,season_id,queue_key,policy,revision),
 FOREIGN KEY(league_id,season_id,queue_key,policy,revision) REFERENCES scrim_validity_policies(league_id,season_id,queue_key,policy,revision)
);
CREATE TRIGGER scrim_ffa_config_guard BEFORE INSERT ON scrim_ffa_config_revisions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.queue_key=NEW.queue_key AND p.policy=NEW.policy AND p.revision=NEW.revision AND p.enabled=1 AND p.team_size=1 AND p.rating_allowed=0 AND p.eligibility_points=0 AND json_extract(p.scoring_json,'$.method')='ffa_map_placement_v1' AND p.map_count=json_array_length(NEW.maps_json))
 OR EXISTS(SELECT 1 FROM json_each(NEW.maps_json) m WHERE json_type(m.value,'$.key') IS NOT 'text' OR json_type(m.value,'$.uid') IS NOT 'text' OR json_type(m.value,'$.name') IS NOT 'text' OR length(json_extract(m.value,'$.key')) NOT BETWEEN 1 AND 120 OR length(json_extract(m.value,'$.uid')) NOT BETWEEN 1 AND 120 OR length(json_extract(m.value,'$.name')) NOT BETWEEN 1 AND 160)
 OR (SELECT count(DISTINCT json_extract(value,'$.key')) FROM json_each(NEW.maps_json))<>json_array_length(NEW.maps_json)
 OR (SELECT count(DISTINCT json_extract(value,'$.uid')) FROM json_each(NEW.maps_json))<>json_array_length(NEW.maps_json)
 THEN RAISE(ABORT,'scrim_ffa_config_invalid') END;
END;
CREATE TRIGGER scrim_ffa_config_no_update BEFORE UPDATE ON scrim_ffa_config_revisions BEGIN SELECT RAISE(ABORT,'scrim_ffa_config_immutable'); END;
CREATE TRIGGER scrim_ffa_config_no_delete BEFORE DELETE ON scrim_ffa_config_revisions BEGIN SELECT RAISE(ABORT,'scrim_ffa_config_immutable'); END;
-- Verify at insertion time, not merely at the earlier coordinator read.
CREATE TRIGGER scrim_ffa_config_plan_guard BEFORE INSERT ON scrim_frozen_plans
WHEN json_type(NEW.plan_json,'$.configRevision') IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_ffa_config_revisions c JOIN scrim_validity_policies p USING(league_id,season_id,queue_key,policy,revision)
 WHERE c.league_id=NEW.league_id AND c.season_id=json_extract(NEW.plan_json,'$.seasonId') AND c.queue_key=json_extract(NEW.plan_json,'$.queueKey')
 AND c.policy=json_extract(NEW.plan_json,'$.policy') AND json_extract(NEW.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1'
 AND c.revision=json_extract(NEW.plan_json,'$.configRevision') AND p.effective_at<=NEW.frozen_at
 AND p.revision=(SELECT MAX(x.revision) FROM scrim_validity_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.queue_key=p.queue_key AND x.policy=p.policy AND x.effective_at<=NEW.frozen_at)
 AND json_array_length(c.maps_json)=json_array_length(NEW.plan_json,'$.maps')
 AND NOT EXISTS(SELECT 1 FROM json_each(c.maps_json) m WHERE json_extract(m.value,'$.key') IS NOT json_extract(NEW.plan_json,'$.maps['||m.key||'].key') OR json_extract(m.value,'$.uid') IS NOT json_extract(NEW.plan_json,'$.maps['||m.key||'].uid'))
 ) THEN RAISE(ABORT,'scrim_ffa_config_changed') END;
END;
