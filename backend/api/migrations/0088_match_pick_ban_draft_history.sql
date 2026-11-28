-- Non-authoritative admin dry runs, scoped to one schedule revision.
CREATE TABLE match_pick_ban_draft_history(
 league_id TEXT NOT NULL,match_id TEXT NOT NULL,schedule_version INTEGER NOT NULL,revision INTEGER NOT NULL CHECK(revision>=1),
 season_id TEXT NOT NULL,round_key TEXT NOT NULL,request_id TEXT NOT NULL,
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),actions_json TEXT NOT NULL CHECK(json_valid(actions_json) AND json_type(actions_json)='array'),
 expected_generation INTEGER NOT NULL,actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL,
 recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version,revision),UNIQUE(league_id,request_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(json_array_length(actions_json)=revision-1)
);
CREATE TRIGGER match_pick_ban_history_guard BEFORE INSERT ON match_pick_ban_draft_history BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM matches m WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.season_id=NEW.season_id AND m.round_key=NEW.round_key AND m.status='scheduled' AND m.schedule_version=NEW.schedule_version AND m.scheduled_start_at>=json_extract(NEW.draft_json,'$.closesAt') AND NOT EXISTS(SELECT 1 FROM match_outcome_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id))
 OR NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT max(revision) FROM match_pick_ban_draft_history WHERE league_id=NEW.league_id AND match_id=NEW.match_id AND schedule_version=NEW.schedule_version),0)
 OR (NEW.revision=1 AND NEW.recorded_at>json_extract(NEW.draft_json,'$.opensAt'))
 OR (NEW.revision>1 AND NOT EXISTS(SELECT 1 FROM match_pick_ban_draft_history h WHERE h.league_id=NEW.league_id AND h.match_id=NEW.match_id AND h.schedule_version=NEW.schedule_version AND h.revision=NEW.revision-1 AND h.draft_json=NEW.draft_json AND h.recorded_at<=NEW.recorded_at
 AND NOT EXISTS(SELECT 1 FROM json_each(h.actions_json) a WHERE json(a.value)<>json(json_extract(NEW.actions_json,'$['||a.key||']')))))
 OR (SELECT count(*) FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=NEW.league_id AND sm.season_id=NEW.season_id AND sm.round_key=NEW.round_key AND sm.status='active' AND lm.status='active')<>json_array_length(NEW.draft_json,'$.pool')
 OR EXISTS(SELECT 1 FROM json_each(NEW.draft_json,'$.pool') p WHERE NOT EXISTS(SELECT 1 FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=NEW.league_id AND sm.season_id=NEW.season_id AND sm.round_key=NEW.round_key AND sm.status='active' AND lm.status='active' AND lm.map_id=json_extract(p.value,'$.key') AND lm.map_uid=json_extract(p.value,'$.uid')))
 THEN RAISE(ABORT,'pick_ban_draft_conflict') END;
END;
CREATE TRIGGER match_pick_ban_history_no_update BEFORE UPDATE ON match_pick_ban_draft_history BEGIN SELECT RAISE(ABORT,'pick_ban_draft_immutable'); END;
CREATE TRIGGER match_pick_ban_history_no_delete BEFORE DELETE ON match_pick_ban_draft_history BEGIN SELECT RAISE(ABORT,'pick_ban_draft_immutable'); END;
