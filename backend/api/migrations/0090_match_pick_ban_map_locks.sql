-- Finalized team selection is a separate immutable map lock.
CREATE TABLE match_pick_ban_map_locks(
 league_id TEXT NOT NULL,match_id TEXT NOT NULL,schedule_version INTEGER NOT NULL,turn_count INTEGER NOT NULL,
 map_uids_json TEXT NOT NULL CHECK(json_valid(map_uids_json) AND json_type(map_uids_json)='array'),
 expected_generation INTEGER NOT NULL,actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL,recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version),
 FOREIGN KEY(league_id,match_id,schedule_version) REFERENCES match_pick_ban_team_sessions(league_id,match_id,schedule_version),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER match_pick_ban_map_lock_guard BEFORE INSERT ON match_pick_ban_map_locks BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM match_pick_ban_team_sessions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id AND m.schedule_version=s.schedule_version
 JOIN season_competition_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=s.policy_revision
 WHERE s.league_id=NEW.league_id AND s.match_id=NEW.match_id AND s.schedule_version=NEW.schedule_version
 AND m.status='scheduled' AND m.season_id=s.season_id AND m.home_team_key=s.home_team_key AND m.away_team_key=s.away_team_key AND m.scheduled_start_at>NEW.recorded_at
 AND p.effective_at<=m.scheduled_start_at AND p.revision=(SELECT max(revision) FROM season_competition_policies WHERE league_id=m.league_id AND season_id=m.season_id AND effective_at<=m.scheduled_start_at)
 AND NEW.turn_count=json_array_length(s.draft_json,'$.turns') AND NEW.turn_count=(SELECT count(*) FROM match_pick_ban_team_actions a WHERE a.league_id=s.league_id AND a.match_id=s.match_id AND a.schedule_version=s.schedule_version)
 AND json_array_length(NEW.map_uids_json)=json_extract(s.draft_json,'$.mapCount')
 AND NEW.map_uids_json=(SELECT json_group_array(uid) FROM (
 SELECT json_extract(j.value,'$.uid') AS uid,a.turn_index AS ordering FROM match_pick_ban_team_actions a JOIN json_each(s.draft_json,'$.pool') j ON json_extract(j.value,'$.key')=a.map_key
 WHERE a.league_id=s.league_id AND a.match_id=s.match_id AND a.schedule_version=s.schedule_version AND a.action='pick'
 UNION ALL
 SELECT json_extract(j.value,'$.uid'),NEW.turn_count FROM json_each(s.draft_json,'$.pool') j
 WHERE json_extract(s.draft_json,'$.appendLastRemaining')=1 AND NOT EXISTS(SELECT 1 FROM match_pick_ban_team_actions a WHERE a.league_id=s.league_id AND a.match_id=s.match_id AND a.schedule_version=s.schedule_version AND a.map_key=json_extract(j.value,'$.key'))
 ORDER BY ordering))
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)
 AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=m.league_id AND r.session_kind='match' AND r.session_id=m.match_id AND r.state<>'closed')
 AND NOT EXISTS(SELECT 1 FROM match_replay_submissions r WHERE r.league_id=m.league_id AND r.match_id=m.match_id)
 )
 OR NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 THEN RAISE(ABORT,'pick_ban_map_lock_conflict') END;
END;
CREATE TRIGGER match_pick_ban_map_lock_no_update BEFORE UPDATE ON match_pick_ban_map_locks BEGIN SELECT RAISE(ABORT,'pick_ban_map_lock_immutable'); END;
CREATE TRIGGER match_pick_ban_map_lock_no_delete BEFORE DELETE ON match_pick_ban_map_locks BEGIN SELECT RAISE(ABORT,'pick_ban_map_lock_immutable'); END;
CREATE TRIGGER match_pick_ban_session_invalidate AFTER INSERT ON match_pick_ban_team_sessions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER match_pick_ban_action_invalidate AFTER INSERT ON match_pick_ban_team_actions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER match_pick_ban_lock_invalidate AFTER INSERT ON match_pick_ban_map_locks BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER match_pick_ban_room_map_guard BEFORE INSERT ON session_room_assignment_revisions
 WHEN NEW.session_kind='match' AND NEW.state<>'closed' AND EXISTS(SELECT 1 FROM match_pick_ban_team_sessions WHERE league_id=NEW.league_id AND match_id=NEW.session_id)
 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM match_pick_ban_map_locks l JOIN matches m ON m.league_id=l.league_id AND m.match_id=l.match_id AND m.schedule_version=l.schedule_version
 WHERE l.league_id=NEW.league_id AND l.match_id=NEW.session_id AND CAST(l.schedule_version AS TEXT)=NEW.scope_token AND l.map_uids_json=NEW.map_uids_json)
 THEN RAISE(ABORT,'room_assignment_context_changed') END;
END;
