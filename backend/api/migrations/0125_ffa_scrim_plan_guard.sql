-- Keep legacy team plans and policy binding intact; permit only explicit no-credit development FFA.
DROP TRIGGER scrim_frozen_plan_guard;
DROP TRIGGER scrim_validity_binding_guard;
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
    AND EXISTS(SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=i.league_id AND p.season_id=i.season_id AND p.queue_key=i.queue_key AND p.policy=i.policy
      AND p.revision=(SELECT MAX(x.revision) FROM scrim_validity_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.queue_key=p.queue_key AND x.policy=p.policy AND x.effective_at<=NEW.frozen_at)
      AND p.enabled=1 AND p.team_size=1 AND json_extract(p.scoring_json,'$.method')='ffa_map_placement_v1'))
  )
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
CREATE TRIGGER scrim_validity_binding_guard BEFORE INSERT ON scrim_validity_bindings BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_frozen_plans f JOIN scrim_intake_sessions s ON s.league_id=f.league_id AND s.scrim_id=f.scrim_id
 JOIN scrim_validity_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.queue_key=s.queue_key AND p.policy=s.policy
 WHERE f.league_id=NEW.league_id AND f.scrim_id=NEW.scrim_id AND f.plan_sha256=NEW.plan_sha256
 AND s.status='collecting' AND s.season_id=NEW.season_id AND s.queue_key=NEW.queue_key AND s.policy=NEW.policy
 AND p.revision=NEW.revision AND p.enabled=1 AND p.effective_at<=f.frozen_at
 AND p.revision=(SELECT MAX(x.revision) FROM scrim_validity_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.queue_key=p.queue_key AND x.policy=p.policy AND x.effective_at<=f.frozen_at)
 AND ((json_extract(f.plan_json,'$.sidePolicyVersion')='slot-order-v1' AND p.team_size*2=json_array_length(f.plan_json,'$.participants') AND COALESCE(json_extract(p.scoring_json,'$.method'),'')<>'ffa_map_placement_v1')
 OR (json_extract(f.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1' AND p.policy='development' AND p.team_size=1 AND json_array_length(f.plan_json,'$.participants')=4 AND json_extract(p.scoring_json,'$.method')='ffa_map_placement_v1')) AND p.map_count=json_array_length(f.plan_json,'$.maps')
 AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=f.league_id AND r.scrim_id=f.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM scrim_plan_activations a WHERE a.league_id=f.league_id AND a.scrim_id=f.scrim_id)
 ) THEN RAISE(ABORT,'scrim_validity_binding_conflict') END;
END;

CREATE TRIGGER scrim_ffa_policy_guard BEFORE INSERT ON scrim_validity_policies
WHEN json_extract(NEW.scoring_json,'$.method')='ffa_map_placement_v1'
AND (NEW.policy<>'development' OR NEW.team_size<>1 OR NEW.rating_allowed<>0 OR NEW.eligibility_points<>0)
BEGIN SELECT RAISE(ABORT,'scrim_validity_binding_conflict'); END;
