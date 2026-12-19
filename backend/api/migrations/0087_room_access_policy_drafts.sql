-- Reviewed configuration drafts only. No native provider or access authority.
CREATE TABLE room_access_policy_drafts(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,policy_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
 policy_json TEXT NOT NULL CHECK(json_valid(policy_json) AND json_type(policy_json)='object'),
 expected_generation INTEGER NOT NULL,actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id,policy_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER room_access_policy_draft_guard BEFORE INSERT ON room_access_policy_drafts BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status IN('planned','registration','active'))
 OR NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT MAX(revision) FROM room_access_policy_drafts WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND policy_id=NEW.policy_id),0)
 OR json_extract(NEW.policy_json,'$.policyId') IS NOT NEW.policy_id OR json_extract(NEW.policy_json,'$.revision') IS NOT NEW.revision OR json_extract(NEW.policy_json,'$.leagueId') IS NOT NEW.league_id
 THEN RAISE(ABORT,'room_access_draft_conflict') END;
END;
CREATE TRIGGER room_access_policy_draft_no_update BEFORE UPDATE ON room_access_policy_drafts BEGIN SELECT RAISE(ABORT,'room_access_draft_immutable'); END;
CREATE TRIGGER room_access_policy_draft_no_delete BEFORE DELETE ON room_access_policy_drafts BEGIN SELECT RAISE(ABORT,'room_access_draft_immutable'); END;
CREATE TRIGGER room_access_policy_draft_generation AFTER INSERT ON room_access_policy_drafts BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
