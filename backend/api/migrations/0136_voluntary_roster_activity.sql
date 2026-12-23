-- Voluntary inactivity is separate from affiliation, substitutes and suspensions.
CREATE TABLE competition_roster_activity_transactions(
 transaction_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,season_id TEXT NOT NULL,division TEXT NOT NULL,franchise_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN('deactivate','activate')),membership_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 slot_key TEXT NOT NULL,policy_revision INTEGER NOT NULL,previous_roster_revision INTEGER NOT NULL,new_roster_revision INTEGER NOT NULL,
 expected_generation INTEGER NOT NULL,effective_at INTEGER NOT NULL CHECK(effective_at>0),actor_tmid_number INTEGER NOT NULL,
 eligibility_review_at INTEGER,eligibility_date TEXT,reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 UNIQUE(league_id,season_id,new_roster_revision),
 FOREIGN KEY(league_id,season_id,previous_roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(membership_id) REFERENCES season_roster_memberships(membership_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(new_roster_revision=previous_roster_revision+1),
 CHECK((action='deactivate' AND eligibility_review_at IS NULL AND eligibility_date IS NULL) OR (action='activate' AND eligibility_review_at IS NOT NULL AND eligibility_date IS NOT NULL))
);
CREATE TRIGGER roster_activity_immutable_update BEFORE UPDATE ON competition_roster_activity_transactions BEGIN SELECT RAISE(ABORT,'roster_activity_immutable'); END;
CREATE TRIGGER roster_activity_immutable_delete BEFORE DELETE ON competition_roster_activity_transactions BEGIN SELECT RAISE(ABORT,'roster_activity_immutable'); END;
CREATE TRIGGER roster_activity_guard BEFORE INSERT ON competition_roster_activity_transactions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM franchise_staff_assignments a JOIN player_records x ON x.league_id=a.league_id AND x.tmid_number=a.tmid_number WHERE a.league_id=NEW.league_id AND a.franchise_key=NEW.franchise_key AND a.tmid_number=NEW.actor_tmid_number AND a.status='active' AND a.position IN('gm','agm') AND a.starts_at<=NEW.effective_at AND (a.ends_at IS NULL OR a.ends_at>NEW.effective_at) AND x.membership_status='active') THEN RAISE(ABORT,'roster_activity_authority_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.previous_roster_revision IS NOT (SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NOT EXISTS(SELECT 1 FROM seasons s JOIN franchises f ON f.league_id=s.league_id JOIN season_roster_memberships m ON m.league_id=s.league_id AND m.season_id=s.season_id AND m.franchise_key=f.franchise_key JOIN player_records x ON x.league_id=m.league_id AND x.tmid_number=m.tmid_number
 JOIN season_division_rosters r ON r.league_id=s.league_id AND r.season_id=s.season_id AND r.revision=NEW.previous_roster_revision
 JOIN season_competition_policies p ON p.league_id=r.league_id AND p.season_id=r.season_id AND p.revision=r.policy_revision
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>NEW.effective_at) AND f.franchise_key=NEW.franchise_key AND f.status='active'
 AND m.membership_id=NEW.membership_id AND m.tmid_number=NEW.tmid_number AND m.status='active' AND m.role_key='player' AND m.left_at IS NULL AND m.joined_at<=NEW.effective_at AND x.membership_status='active'
 AND r.policy_revision=NEW.policy_revision AND r.effective_at<NEW.effective_at
 AND json_type(p.policy_json,'$.rosterManagement.inactiveRoster.activationEndsAt')='integer'
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.slots') z
 JOIN json_each(g.value,CASE NEW.action WHEN 'deactivate' THEN '$.players' ELSE '$.inactivePlayers' END) u
 WHERE json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key
 AND json_extract(z.value,'$.slotKey')=NEW.slot_key AND json_extract(u.value,'$.slotKey')=NEW.slot_key AND json_extract(u.value,'$.membershipId')=NEW.membership_id AND json_extract(u.value,'$.tmidNumber')=NEW.tmid_number AND json_extract(u.value,'$.accountId')=x.tm_account_id
 AND ((NEW.action='deactivate' AND json_extract(z.value,'$.membershipId')=NEW.membership_id) OR (NEW.action='activate' AND json_type(z.value,'$.membershipId')='null')))
 AND (NEW.action='deactivate' OR (NEW.effective_at<json_extract(p.policy_json,'$.rosterManagement.inactiveRoster.activationEndsAt')
 AND EXISTS(SELECT 1 FROM json_each(p.policy_json,'$.salaryCap.divisions') c WHERE c.key=NEW.division AND json_extract(c.value,'$.enforcement')='roster_transactions')
 AND EXISTS(SELECT 1 FROM season_registrations sr WHERE sr.league_id=m.league_id AND sr.season_id=m.season_id AND sr.tmid_number=m.tmid_number AND sr.status='active'))))
 THEN RAISE(ABORT,'roster_activity_context_changed') END;
 -- A new global roster revision would invalidate an already frozen future lineup,
 -- even in another division. Until scoped revision rebinding exists, block it.
 SELECT CASE WHEN EXISTS(SELECT 1 FROM competition_match_lineups l JOIN matches m ON m.league_id=l.league_id AND m.match_id=l.match_id WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id AND m.status='scheduled' AND m.schedule_version=l.schedule_version AND m.scheduled_start_at>=NEW.effective_at) THEN RAISE(ABORT,'roster_activity_lineup_locked') END;
 SELECT CASE WHEN NEW.action='activate' AND (NOT EXISTS(
 SELECT 1 FROM competition_eligibility_reviews e WHERE e.league_id=NEW.league_id AND e.season_id=NEW.season_id AND e.division=NEW.division AND e.franchise_key=NEW.franchise_key AND e.slot_key=NEW.slot_key AND e.reviewed_tmid_number=NEW.tmid_number AND e.effective_at=NEW.eligibility_review_at AND e.effective_at<=NEW.effective_at AND e.decision='window'
 AND NEW.eligibility_date BETWEEN e.eligible_from AND e.eligible_through
 AND NEW.eligibility_date IN(date(NEW.effective_at,'unixepoch','-4 hours'),date(NEW.effective_at,'unixepoch','-5 hours'))
 AND NOT EXISTS(SELECT 1 FROM season_division_rosters rr,json_each(rr.roster_json,'$.groups') gg,json_each(gg.value,'$.slots') zz WHERE rr.league_id=e.league_id AND rr.season_id=e.season_id AND rr.effective_at>=e.effective_at AND rr.effective_at<=NEW.effective_at AND json_extract(gg.value,'$.division')=e.division AND json_extract(gg.value,'$.franchiseKey')=e.franchise_key AND json_extract(zz.value,'$.slotKey')=e.slot_key AND json_extract(zz.value,'$.membershipId') IS NOT NULL AND json_extract(zz.value,'$.membershipId')<>NEW.membership_id)
 AND NOT EXISTS(SELECT 1 FROM competition_eligibility_reviews n WHERE n.league_id=e.league_id AND n.season_id=e.season_id AND n.division=e.division AND n.franchise_key=e.franchise_key AND n.slot_key=e.slot_key AND n.effective_at>e.effective_at AND n.effective_at<=NEW.effective_at)
 ) OR EXISTS(SELECT 1 FROM competition_suspensions s LEFT JOIN competition_suspension_releases r ON r.league_id=s.league_id AND r.suspension_id=s.suspension_id WHERE s.league_id=NEW.league_id AND s.tmid_number=NEW.tmid_number AND s.scope IN('official','both') AND s.starts_at<=NEW.effective_at AND (s.ends_at IS NULL OR s.ends_at>NEW.effective_at) AND (r.released_at IS NULL OR r.released_at>NEW.effective_at) AND NOT EXISTS(SELECT 1 FROM competition_suspension_match_terms t WHERE t.league_id=s.league_id AND t.suspension_id=s.suspension_id AND t.required_matches<=(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=t.league_id AND c.suspension_id=t.suspension_id AND c.recorded_at<=NEW.effective_at))))
 THEN RAISE(ABORT,'roster_activity_eligibility_unconfirmed') END;
END;
-- Audit insertion creates exactly one new immutable roster from stored data.
-- Inactive entry keeps its prior slot key as provenance, not a reservation.
CREATE TRIGGER roster_activity_apply AFTER INSERT ON competition_roster_activity_transactions BEGIN
 INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at)
 SELECT NEW.league_id,NEW.season_id,NEW.new_roster_revision,NEW.effective_at,NEW.policy_revision,
 json_set(r.roster_json,'$.groups['||g.key||']',json_set(g.value,
 '$.slots['||z.key||'].membershipId',CASE NEW.action WHEN 'activate' THEN NEW.membership_id ELSE NULL END,
 '$.players',json((SELECT json_group_array(json(v)) FROM (SELECT v FROM (
 SELECT value AS v FROM json_each(g.value,'$.players') WHERE json_extract(value,'$.membershipId')<>NEW.membership_id
 UNION ALL SELECT u.value WHERE NEW.action='activate'  ) ORDER BY json_extract(v,'$.tmidNumber')))),
 '$.inactivePlayers',json((SELECT json_group_array(json(v)) FROM (SELECT v FROM (
 SELECT value AS v FROM json_each(g.value,'$.inactivePlayers') WHERE json_extract(value,'$.membershipId')<>NEW.membership_id
 UNION ALL SELECT u.value WHERE NEW.action='deactivate'  ) ORDER BY json_extract(v,'$.tmidNumber')))))),
 NEW.actor_tmid_number,NEW.reason,NEW.effective_at
 FROM season_division_rosters r JOIN json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.slots') z
 JOIN json_each(g.value,CASE NEW.action WHEN 'deactivate' THEN '$.players' ELSE '$.inactivePlayers' END) u
 WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.revision=NEW.previous_roster_revision
 AND json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key AND json_extract(z.value,'$.slotKey')=NEW.slot_key AND json_extract(u.value,'$.membershipId')=NEW.membership_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'roster_activity_context_changed') END;
END;
-- All unrelated roster writers must preserve the entire inactive population.
CREATE TRIGGER roster_activity_population_guard BEFORE INSERT ON season_division_rosters
 WHEN NOT EXISTS(SELECT 1 FROM competition_roster_activity_transactions a WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.new_roster_revision=NEW.revision)
 BEGIN
 SELECT CASE WHEN EXISTS(
 SELECT json_extract(g.value,'$.division'),json_extract(g.value,'$.franchiseKey'),x.value FROM season_division_rosters r,json_each(r.roster_json,'$.groups') g,json_each(g.value,'$.inactivePlayers') x WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.revision=NEW.revision-1
 EXCEPT SELECT json_extract(g.value,'$.division'),json_extract(g.value,'$.franchiseKey'),x.value FROM json_each(NEW.roster_json,'$.groups') g,json_each(g.value,'$.inactivePlayers') x
 ) OR EXISTS(
 SELECT json_extract(g.value,'$.division'),json_extract(g.value,'$.franchiseKey'),x.value FROM json_each(NEW.roster_json,'$.groups') g,json_each(g.value,'$.inactivePlayers') x
 EXCEPT SELECT json_extract(g.value,'$.division'),json_extract(g.value,'$.franchiseKey'),x.value FROM season_division_rosters r,json_each(r.roster_json,'$.groups') g,json_each(g.value,'$.inactivePlayers') x WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.revision=NEW.revision-1
 ) OR EXISTS(SELECT 1 FROM json_each(NEW.roster_json,'$.groups') g JOIN json_each(g.value,'$.inactivePlayers') i JOIN json_each(NEW.roster_json,'$.groups') h JOIN json_each(json_array(json_extract(h.value,'$.players'),json_extract(h.value,'$.substitutePlayers'),json_extract(h.value,'$.displacedPlayers'))) k JOIN json_each(k.value) a WHERE json_extract(i.value,'$.tmidNumber')=json_extract(a.value,'$.tmidNumber'))
 THEN RAISE(ABORT,'roster_activity_transaction_required') END;
END;
