-- Room-based, no-credit FFA pilot. Existing map-based plans retain their guards.
DROP TRIGGER scrim_frozen_plan_guard;
DROP TRIGGER scrim_validity_bind_on_freeze;
CREATE TRIGGER scrim_frozen_plan_guard BEFORE INSERT ON scrim_frozen_plans BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM scrim_intake_sessions i JOIN seasons s ON s.league_id=i.league_id AND s.season_id=i.season_id
  WHERE i.league_id=NEW.league_id AND i.scrim_id=NEW.scrim_id AND i.status='collecting' AND i.created_at=NEW.frozen_at
  AND s.status IN('registration','active') AND (s.ends_at IS NULL OR s.ends_at>NEW.frozen_at)
  AND json_extract(NEW.plan_json,'$.schema')='zenith.scrim-plan.v1'
  AND json_extract(NEW.plan_json,'$.leagueId')=i.league_id AND json_extract(NEW.plan_json,'$.scrimId')=i.scrim_id
  AND json_extract(NEW.plan_json,'$.seasonId')=i.season_id AND json_extract(NEW.plan_json,'$.queueKey')=i.queue_key
  AND json_extract(NEW.plan_json,'$.policy')=i.policy AND json_extract(NEW.plan_json,'$.frozenAt')=NEW.frozen_at
  AND json_extract(NEW.plan_json,'$.sidePolicyVersion') IN ('slot-order-v1','ffa-slot-order-v1') AND json_type(NEW.plan_json,'$.scoringPolicy')='null'
  AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=i.league_id AND r.scrim_id=i.scrim_id)
  AND json_type(NEW.plan_json,'$.participants')='array' AND json_array_length(NEW.plan_json,'$.participants') BETWEEN 2 AND 64
  AND json_array_length(NEW.plan_json,'$.participants')%2=0
  AND (
   (json_extract(NEW.plan_json,'$.sidePolicyVersion')='slot-order-v1'
    AND (SELECT count(*) FROM json_each(NEW.plan_json,'$.participants') p WHERE json_extract(p.value,'$.side')='A')=json_array_length(NEW.plan_json,'$.participants')/2
    AND (SELECT count(*) FROM json_each(NEW.plan_json,'$.participants') p WHERE json_extract(p.value,'$.side')='B')=json_array_length(NEW.plan_json,'$.participants')/2)
   OR (json_extract(NEW.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1' AND i.policy='development'
    AND json_array_length(NEW.plan_json,'$.participants')=4
    AND (SELECT count(DISTINCT json_extract(p.value,'$.side')) FROM json_each(NEW.plan_json,'$.participants') p WHERE json_extract(p.value,'$.side') IN('A','B','C','D'))=4
    AND ((json_extract(NEW.plan_json,'$.roomPolicy.kind')='room-rotation-v1'
      AND json_extract(NEW.plan_json,'$.roomPolicy.mapCount')=3 AND i.queue_key='pilot' AND i.season_id<>'sandbox-weekend'
      AND json_type(NEW.plan_json,'$.configRevision') IS NULL)
     OR EXISTS(SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=i.league_id AND p.season_id=i.season_id AND p.queue_key=i.queue_key AND p.policy=i.policy
      AND p.revision=(SELECT MAX(x.revision) FROM scrim_validity_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.queue_key=p.queue_key AND x.policy=p.policy AND x.effective_at<=NEW.frozen_at)
      AND p.enabled=1 AND p.team_size=1 AND json_extract(p.scoring_json,'$.method')='ffa_map_placement_v1')))
  )
  AND (SELECT count(DISTINCT json_extract(p.value,'$.tmidNumber')) FROM json_each(NEW.plan_json,'$.participants') p)=json_array_length(NEW.plan_json,'$.participants')
  AND (SELECT count(*) FROM scrim_intake_participants p WHERE p.league_id=i.league_id AND p.scrim_id=i.scrim_id)=json_array_length(NEW.plan_json,'$.participants')
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.plan_json,'$.participants') p WHERE NOT EXISTS(
    SELECT 1 FROM scrim_intake_participants a JOIN player_records r ON r.league_id=a.league_id AND r.tmid_number=a.tmid_number
    WHERE a.league_id=i.league_id AND a.scrim_id=i.scrim_id AND a.tmid_number=json_extract(p.value,'$.tmidNumber')
    AND r.discord_user_id=json_extract(p.value,'$.discordUserId') AND r.tm_account_id=json_extract(p.value,'$.accountId') AND r.tm_name=json_extract(p.value,'$.name') AND r.membership_status='active'))
  AND json_type(NEW.plan_json,'$.maps')='array' AND
  ((json_type(NEW.plan_json,'$.roomPolicy') IS NULL AND json_array_length(NEW.plan_json,'$.maps') BETWEEN 1 AND 32)
   OR (json_extract(NEW.plan_json,'$.roomPolicy.kind')='room-rotation-v1' AND json_extract(NEW.plan_json,'$.roomPolicy.mapCount')=3
    AND json_extract(NEW.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1' AND i.policy='development'
    AND i.queue_key='pilot' AND i.season_id<>'sandbox-weekend' AND json_array_length(NEW.plan_json,'$.maps')=0
    AND json_type(NEW.plan_json,'$.configRevision') IS NULL))
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.plan_json,'$.maps') m WHERE json_extract(m.value,'$.order') IS NOT CAST(m.key AS INTEGER)+1 OR COALESCE(length(json_extract(m.value,'$.uid')),0)=0 OR COALESCE(length(json_extract(m.value,'$.key')),0)=0)
 ) THEN RAISE(ABORT,'scrim_plan_context_changed') END;
END;
CREATE TRIGGER scrim_validity_bind_on_freeze AFTER INSERT ON scrim_frozen_plans WHEN json_type(NEW.plan_json,'$.roomPolicy') IS NULL BEGIN
 SELECT CASE WHEN json_extract(NEW.plan_json,'$.policy')<>'development' AND NOT EXISTS(
 SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=NEW.league_id
 AND p.season_id=json_extract(NEW.plan_json,'$.seasonId') AND p.queue_key=json_extract(NEW.plan_json,'$.queueKey')
 AND p.policy=json_extract(NEW.plan_json,'$.policy') AND p.effective_at<=NEW.frozen_at)
 THEN RAISE(ABORT,'scrim_validity_policy_required') END;
 INSERT INTO scrim_validity_bindings(league_id,scrim_id,season_id,queue_key,policy,revision,plan_sha256)
 SELECT NEW.league_id,NEW.scrim_id,p.season_id,p.queue_key,p.policy,p.revision,NEW.plan_sha256 FROM scrim_validity_policies p
 WHERE p.league_id=NEW.league_id AND p.season_id=json_extract(NEW.plan_json,'$.seasonId')
 AND p.queue_key=json_extract(NEW.plan_json,'$.queueKey') AND p.policy=json_extract(NEW.plan_json,'$.policy') AND p.effective_at<=NEW.frozen_at
 ORDER BY p.revision DESC LIMIT 1;
END;
-- Operator-managed existing rooms. No provider writes or automatic provisioning.
CREATE TABLE scrim_room_pool(
 league_id TEXT NOT NULL,server_login TEXT NOT NULL,room_name TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),updated_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,server_login),
 CHECK(length(server_login) BETWEEN 1 AND 120),CHECK(length(room_name) BETWEEN 1 AND 120)
);

-- Preserve the existing immutable manual association contract. Production
-- policies can use it only for a currently enabled, explicitly pooled room.
DROP TRIGGER scrim_manual_room_context_guard;
CREATE TRIGGER scrim_manual_room_context_guard BEFORE INSERT ON scrim_manual_room_contexts BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=p.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.status='collecting' AND p.plan_sha256=NEW.scope_token
 AND (s.policy='development' AND (s.queue_key<>'pilot' OR EXISTS(SELECT 1 FROM scrim_room_pool q WHERE q.league_id=NEW.league_id
 AND q.server_login=NEW.server_login AND q.room_name=NEW.room_name AND q.enabled=1))))
 OR EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind='scrim' AND r.session_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=NEW.league_id AND m.server_login=NEW.server_login AND s.status='collecting')
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.server_login=NEW.server_login AND r.state<>'closed')
 THEN RAISE(ABORT,'manual_room_context_conflict') END;
END;

-- A provider assignment must not take a room already reserved for a scrim.
CREATE TRIGGER scrim_pool_provider_collision BEFORE INSERT ON session_room_assignment_revisions
 WHEN NEW.state<>'closed' AND NEW.server_login IS NOT NULL
 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s
 ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=NEW.league_id AND m.server_login=NEW.server_login AND s.status='collecting')
 THEN RAISE(ABORT,'room_assignment_room_conflict') END;
 END;

CREATE INDEX scrim_room_history_player ON scrim_intake_participants(league_id,tmid_number,scrim_id);
CREATE INDEX scrim_room_history_login ON scrim_manual_room_contexts(league_id,server_login,recorded_at DESC);
