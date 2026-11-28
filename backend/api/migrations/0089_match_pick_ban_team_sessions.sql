-- Explicit per-fixture authorization of a fresh team selection session.
-- Dry-run actions are never copied into this journal.
CREATE TABLE match_pick_ban_team_sessions(
 league_id TEXT NOT NULL,match_id TEXT NOT NULL,schedule_version INTEGER NOT NULL,
 season_id TEXT NOT NULL,home_team_key TEXT NOT NULL,away_team_key TEXT NOT NULL,
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),policy_revision INTEGER NOT NULL,
 positions_json TEXT NOT NULL CHECK(json_valid(positions_json) AND json_array_length(positions_json)>0),
 expected_generation INTEGER NOT NULL,actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL,recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE match_pick_ban_team_actions(
 league_id TEXT NOT NULL,match_id TEXT NOT NULL,schedule_version INTEGER NOT NULL,turn_index INTEGER NOT NULL CHECK(turn_index>=0),
 request_id TEXT NOT NULL,side TEXT NOT NULL CHECK(side IN('home','away')),action TEXT NOT NULL CHECK(action IN('pick','ban')),map_key TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,assignment_id TEXT NOT NULL,expected_generation INTEGER NOT NULL,recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version,turn_index),UNIQUE(league_id,request_id),UNIQUE(league_id,match_id,schedule_version,map_key),
 FOREIGN KEY(league_id,match_id,schedule_version) REFERENCES match_pick_ban_team_sessions(league_id,match_id,schedule_version),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(assignment_id) REFERENCES franchise_staff_assignments(assignment_id)
);
CREATE TRIGGER match_pick_ban_team_session_guard BEFORE INSERT ON match_pick_ban_team_sessions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM matches m JOIN match_pick_ban_draft_history d ON d.league_id=m.league_id AND d.match_id=m.match_id AND d.schedule_version=m.schedule_version AND d.revision=1
 JOIN season_competition_policies p ON p.league_id=m.league_id AND p.season_id=m.season_id AND p.revision=NEW.policy_revision
 WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.status='scheduled' AND m.schedule_version=NEW.schedule_version AND m.season_id=NEW.season_id
 AND m.home_team_key=NEW.home_team_key AND m.away_team_key=NEW.away_team_key AND d.draft_json=NEW.draft_json
 AND p.effective_at<=m.scheduled_start_at AND p.revision=(SELECT max(revision) FROM season_competition_policies WHERE league_id=m.league_id AND season_id=m.season_id AND effective_at<=m.scheduled_start_at)
 AND json_extract(p.policy_json,'$.scoring.mapCount')=json_extract(NEW.draft_json,'$.mapCount')
 AND NEW.recorded_at<=json_extract(NEW.draft_json,'$.opensAt') AND m.scheduled_start_at>=json_extract(NEW.draft_json,'$.closesAt')
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id))
 OR NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 THEN RAISE(ABORT,'pick_ban_team_context_changed') END;
END;
CREATE TRIGGER match_pick_ban_team_action_guard BEFORE INSERT ON match_pick_ban_team_actions BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM match_pick_ban_team_sessions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id AND m.schedule_version=s.schedule_version
 JOIN franchise_staff_assignments f ON f.assignment_id=NEW.assignment_id AND f.league_id=s.league_id AND f.tmid_number=NEW.actor_tmid_number
 JOIN player_records p ON p.league_id=f.league_id AND p.tmid_number=f.tmid_number
 WHERE s.league_id=NEW.league_id AND s.match_id=NEW.match_id AND s.schedule_version=NEW.schedule_version
 AND m.status='scheduled' AND m.season_id=s.season_id AND m.home_team_key=s.home_team_key AND m.away_team_key=s.away_team_key
 AND f.status='active' AND f.starts_at<=NEW.recorded_at AND (f.ends_at IS NULL OR f.ends_at>NEW.recorded_at) AND p.membership_status='active'
 AND f.franchise_key=CASE NEW.side WHEN 'home' THEN s.home_team_key ELSE s.away_team_key END
 AND EXISTS(SELECT 1 FROM json_each(s.positions_json) WHERE value=f.position)
 AND NOT EXISTS(SELECT 1 FROM franchise_staff_assignments other WHERE other.league_id=f.league_id AND other.tmid_number=f.tmid_number AND other.franchise_key=CASE NEW.side WHEN 'home' THEN s.away_team_key ELSE s.home_team_key END AND other.status='active' AND other.starts_at<=NEW.recorded_at AND (other.ends_at IS NULL OR other.ends_at>NEW.recorded_at))
 AND NOT EXISTS(SELECT 1 FROM match_pick_ban_team_actions prior WHERE prior.league_id=s.league_id AND prior.match_id=s.match_id AND prior.schedule_version=s.schedule_version AND prior.actor_tmid_number=NEW.actor_tmid_number AND prior.side<>NEW.side)
 AND NEW.side=json_extract(s.draft_json,'$.turns['||NEW.turn_index||'].side') AND NEW.action=json_extract(s.draft_json,'$.turns['||NEW.turn_index||'].action')
 AND EXISTS(SELECT 1 FROM json_each(s.draft_json,'$.pool') WHERE json_extract(value,'$.key')=NEW.map_key)
 AND NEW.recorded_at>=COALESCE((SELECT max(recorded_at) FROM match_pick_ban_team_actions a WHERE a.league_id=s.league_id AND a.match_id=s.match_id AND a.schedule_version=s.schedule_version),json_extract(s.draft_json,'$.opensAt'))
 AND NEW.recorded_at<min(json_extract(s.draft_json,'$.closesAt'),COALESCE((SELECT max(recorded_at) FROM match_pick_ban_team_actions a WHERE a.league_id=s.league_id AND a.match_id=s.match_id AND a.schedule_version=s.schedule_version),json_extract(s.draft_json,'$.opensAt'))+json_extract(s.draft_json,'$.turns['||NEW.turn_index||'].seconds'))
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id))
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.turn_index<>(SELECT count(*) FROM match_pick_ban_team_actions WHERE league_id=NEW.league_id AND match_id=NEW.match_id AND schedule_version=NEW.schedule_version)
 THEN RAISE(ABORT,'pick_ban_team_context_changed') END;
END;
CREATE TRIGGER match_pick_ban_team_sessions_no_update BEFORE UPDATE ON match_pick_ban_team_sessions BEGIN SELECT RAISE(ABORT,'pick_ban_team_immutable'); END;
CREATE TRIGGER match_pick_ban_team_sessions_no_delete BEFORE DELETE ON match_pick_ban_team_sessions BEGIN SELECT RAISE(ABORT,'pick_ban_team_immutable'); END;
CREATE TRIGGER match_pick_ban_team_actions_no_update BEFORE UPDATE ON match_pick_ban_team_actions BEGIN SELECT RAISE(ABORT,'pick_ban_team_immutable'); END;
CREATE TRIGGER match_pick_ban_team_actions_no_delete BEFORE DELETE ON match_pick_ban_team_actions BEGIN SELECT RAISE(ABORT,'pick_ban_team_immutable'); END;
