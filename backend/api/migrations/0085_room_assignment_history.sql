-- Append-only room reports, not proof of native admission, start or results.
CREATE TABLE session_room_assignment_revisions(
 league_id TEXT NOT NULL,session_kind TEXT NOT NULL CHECK(session_kind IN('match','scrim')),session_id TEXT NOT NULL,season_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),plan_id TEXT NOT NULL,scope_token TEXT NOT NULL,expected_generation INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('planned','provisioning','reported_ready','uncertain','closed')),
 provider TEXT NOT NULL CHECK(provider IN('nadeo-club','nadeo-competition')),club_id INTEGER NOT NULL CHECK(club_id>0),
 room_name TEXT NOT NULL CHECK(length(room_name) BETWEEN 1 AND 20),map_uids_json TEXT NOT NULL CHECK(json_valid(map_uids_json) AND json_type(map_uids_json)='array' AND json_array_length(map_uids_json) BETWEEN 1 AND 32),
 activity_id TEXT,internal_room_id TEXT,server_login TEXT,
 source TEXT NOT NULL CHECK(source IN('staff_attested','coordinator_reported')),actor_tmid_number INTEGER,
 request_id TEXT NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,session_kind,session_id,revision),UNIQUE(league_id,request_id),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK((session_kind='match' AND source='staff_attested' AND actor_tmid_number IS NOT NULL) OR (session_kind='scrim' AND source='coordinator_reported' AND actor_tmid_number IS NULL)),
 CHECK(state<>'reported_ready' OR (activity_id IS NOT NULL AND length(activity_id)>0 AND internal_room_id IS NOT NULL AND length(internal_room_id)>0))
);
CREATE VIEW current_session_room_assignments AS SELECT r.* FROM session_room_assignment_revisions r
 WHERE NOT EXISTS(SELECT 1 FROM session_room_assignment_revisions n WHERE n.league_id=r.league_id AND n.session_kind=r.session_kind AND n.session_id=r.session_id AND n.revision>r.revision);
CREATE INDEX session_room_assignment_provider_idx ON session_room_assignment_revisions(provider,club_id,activity_id);
CREATE TRIGGER session_room_assignment_guard BEFORE INSERT ON session_room_assignment_revisions BEGIN
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT revision FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind=NEW.session_kind AND r.session_id=NEW.session_id),0)
 OR (NEW.session_kind='match' AND NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active'))
 OR (NEW.state<>'closed' AND NOT (
 (NEW.session_kind='match' AND EXISTS(SELECT 1 FROM matches m WHERE m.league_id=NEW.league_id AND m.match_id=NEW.session_id AND m.season_id=NEW.season_id AND m.status='scheduled' AND m.scheduled_start_at IS NOT NULL AND CAST(m.schedule_version AS TEXT)=NEW.scope_token AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)))
 OR (NEW.session_kind='scrim' AND EXISTS(SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.session_id AND s.season_id=NEW.season_id AND s.status='collecting' AND p.plan_sha256=NEW.scope_token AND NEW.map_uids_json=(SELECT json_group_array(json_extract(j.value,'$.uid')) FROM json_each(p.plan_json,'$.maps') j)))))
 OR EXISTS(SELECT 1 FROM json_each(NEW.map_uids_json) j WHERE j.type<>'text' OR length(j.value) NOT BETWEEN 1 AND 120)
 THEN RAISE(ABORT,'room_assignment_context_changed') END;
 SELECT CASE WHEN NEW.state='planned' AND (NEW.activity_id IS NOT NULL OR NEW.internal_room_id IS NOT NULL OR NEW.server_login IS NOT NULL
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind=NEW.session_kind AND r.session_id=NEW.session_id AND r.state<>'closed')
 OR EXISTS(SELECT 1 FROM session_room_assignment_revisions r WHERE r.league_id=NEW.league_id AND r.plan_id=NEW.plan_id))
 THEN RAISE(ABORT,'room_assignment_transition_invalid') END;
 SELECT CASE WHEN NEW.state<>'planned' AND NOT EXISTS(
 SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind=NEW.session_kind AND r.session_id=NEW.session_id
 AND r.plan_id=NEW.plan_id AND r.scope_token=NEW.scope_token AND r.season_id=NEW.season_id AND r.provider=NEW.provider AND r.club_id=NEW.club_id AND r.room_name=NEW.room_name AND r.map_uids_json=NEW.map_uids_json
 AND NEW.recorded_at>=r.recorded_at
 AND (r.state='planned' AND NEW.state IN('provisioning','closed') OR r.state='provisioning' AND NEW.state IN('reported_ready','uncertain','closed') OR r.state='reported_ready' AND NEW.state IN('uncertain','closed') OR r.state='uncertain' AND NEW.state IN('reported_ready','closed'))
 AND (r.activity_id IS NULL OR NEW.activity_id IS r.activity_id) AND (r.internal_room_id IS NULL OR NEW.internal_room_id IS r.internal_room_id) AND (r.server_login IS NULL OR NEW.server_login IS r.server_login)
 AND (NEW.state IN('reported_ready','uncertain') OR (NEW.activity_id IS r.activity_id AND NEW.internal_room_id IS r.internal_room_id AND NEW.server_login IS r.server_login)))
 THEN RAISE(ABORT,'room_assignment_transition_invalid') END;
 SELECT CASE WHEN NEW.state<>'closed' AND EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.state<>'closed' AND NOT(r.league_id=NEW.league_id AND r.session_kind=NEW.session_kind AND r.session_id=NEW.session_id) AND r.provider=NEW.provider AND r.club_id=NEW.club_id
 AND ((NEW.activity_id IS NOT NULL AND r.activity_id=NEW.activity_id) OR (NEW.internal_room_id IS NOT NULL AND r.internal_room_id=NEW.internal_room_id) OR (NEW.server_login IS NOT NULL AND r.server_login=NEW.server_login)))
 THEN RAISE(ABORT,'room_assignment_provider_conflict') END;
END;
CREATE TRIGGER session_room_assignment_generation AFTER INSERT ON session_room_assignment_revisions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE NEW.session_kind='match' AND league_id=NEW.league_id AND match_id=NEW.session_id;
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE NEW.session_kind='scrim' AND league_id=NEW.league_id AND scrim_id=NEW.session_id;
END;
CREATE TRIGGER session_room_assignment_no_update BEFORE UPDATE ON session_room_assignment_revisions BEGIN SELECT RAISE(ABORT,'room_assignment_immutable'); END;
CREATE TRIGGER session_room_assignment_no_delete BEFORE DELETE ON session_room_assignment_revisions BEGIN SELECT RAISE(ABORT,'room_assignment_immutable'); END;
