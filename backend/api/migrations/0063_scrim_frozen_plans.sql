-- Prospective, immutable scrim plan. Legacy sessions remain unplanned.
CREATE TABLE scrim_frozen_plans (
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,
 plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 frozen_at INTEGER NOT NULL CHECK(frozen_at>0),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id)
);
CREATE TRIGGER scrim_frozen_plan_guard BEFORE INSERT ON scrim_frozen_plans BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM scrim_intake_sessions i JOIN seasons s ON s.league_id=i.league_id AND s.season_id=i.season_id
  WHERE i.league_id=NEW.league_id AND i.scrim_id=NEW.scrim_id AND i.status='collecting' AND i.created_at=NEW.frozen_at
  AND s.status IN('registration','active') AND (s.ends_at IS NULL OR s.ends_at>NEW.frozen_at)
  AND json_extract(NEW.plan_json,'$.schema')='zenith.scrim-plan.v1'
  AND json_extract(NEW.plan_json,'$.leagueId')=i.league_id AND json_extract(NEW.plan_json,'$.scrimId')=i.scrim_id
  AND json_extract(NEW.plan_json,'$.seasonId')=i.season_id AND json_extract(NEW.plan_json,'$.queueKey')=i.queue_key
  AND json_extract(NEW.plan_json,'$.policy')=i.policy AND json_extract(NEW.plan_json,'$.frozenAt')=NEW.frozen_at
  AND json_extract(NEW.plan_json,'$.sidePolicyVersion')='slot-order-v1' AND json_type(NEW.plan_json,'$.scoringPolicy')='null'
  AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=i.league_id AND r.scrim_id=i.scrim_id)
  AND json_type(NEW.plan_json,'$.participants')='array' AND json_array_length(NEW.plan_json,'$.participants') BETWEEN 2 AND 64
  AND json_array_length(NEW.plan_json,'$.participants')%2=0
  AND (SELECT count(*) FROM json_each(NEW.plan_json,'$.participants') p WHERE json_extract(p.value,'$.side')='A')=json_array_length(NEW.plan_json,'$.participants')/2
  AND (SELECT count(*) FROM json_each(NEW.plan_json,'$.participants') p WHERE json_extract(p.value,'$.side')='B')=json_array_length(NEW.plan_json,'$.participants')/2
  AND (SELECT count(DISTINCT json_extract(p.value,'$.tmidNumber')) FROM json_each(NEW.plan_json,'$.participants') p)=json_array_length(NEW.plan_json,'$.participants')
  AND (SELECT count(*) FROM scrim_intake_participants p WHERE p.league_id=i.league_id AND p.scrim_id=i.scrim_id)=json_array_length(NEW.plan_json,'$.participants')
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.plan_json,'$.participants') p WHERE NOT EXISTS(
    SELECT 1 FROM scrim_intake_participants a JOIN player_records r ON r.league_id=a.league_id AND r.tmid_number=a.tmid_number
    WHERE a.league_id=i.league_id AND a.scrim_id=i.scrim_id AND a.tmid_number=json_extract(p.value,'$.tmidNumber')
    AND r.discord_user_id=json_extract(p.value,'$.discordUserId') AND r.tm_account_id=json_extract(p.value,'$.accountId') AND r.tm_name=json_extract(p.value,'$.name') AND r.membership_status='active'))
  AND json_type(NEW.plan_json,'$.maps')='array' AND json_array_length(NEW.plan_json,'$.maps') BETWEEN 1 AND 32
  AND NOT EXISTS(SELECT 1 FROM json_each(NEW.plan_json,'$.maps') m WHERE json_extract(m.value,'$.order') IS NOT CAST(m.key AS INTEGER)+1 OR COALESCE(length(json_extract(m.value,'$.uid')),0)=0 OR COALESCE(length(json_extract(m.value,'$.key')),0)=0)
 ) THEN RAISE(ABORT,'scrim_plan_context_changed') END;
END;
CREATE TRIGGER scrim_frozen_plan_no_update BEFORE UPDATE ON scrim_frozen_plans BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
CREATE TRIGGER scrim_frozen_plan_no_delete BEFORE DELETE ON scrim_frozen_plans BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
CREATE TRIGGER scrim_frozen_session_scope_guard BEFORE UPDATE ON scrim_intake_sessions
 WHEN EXISTS(SELECT 1 FROM scrim_frozen_plans p WHERE p.league_id=OLD.league_id AND p.scrim_id=OLD.scrim_id)
 AND (NEW.league_id IS NOT OLD.league_id OR NEW.scrim_id IS NOT OLD.scrim_id OR NEW.season_id IS NOT OLD.season_id OR NEW.queue_key IS NOT OLD.queue_key OR NEW.policy IS NOT OLD.policy OR NEW.created_at IS NOT OLD.created_at)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
CREATE TRIGGER scrim_frozen_participant_no_insert BEFORE INSERT ON scrim_intake_participants
 WHEN EXISTS(SELECT 1 FROM scrim_frozen_plans p WHERE p.league_id=NEW.league_id AND p.scrim_id=NEW.scrim_id)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
CREATE TRIGGER scrim_frozen_participant_no_update BEFORE UPDATE ON scrim_intake_participants
 WHEN EXISTS(SELECT 1 FROM scrim_frozen_plans p WHERE (p.league_id=OLD.league_id AND p.scrim_id=OLD.scrim_id) OR (p.league_id=NEW.league_id AND p.scrim_id=NEW.scrim_id))
 BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
CREATE TRIGGER scrim_frozen_participant_no_delete BEFORE DELETE ON scrim_intake_participants
 WHEN EXISTS(SELECT 1 FROM scrim_frozen_plans p WHERE p.league_id=OLD.league_id AND p.scrim_id=OLD.scrim_id)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_immutable'); END;
