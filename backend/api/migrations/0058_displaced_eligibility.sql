-- Personal eligibility reviews for displaced players, independent of slot epochs.
CREATE TABLE competition_displaced_eligibility_reviews (
 displacement_id TEXT NOT NULL REFERENCES competition_roster_displacements(transaction_id),
 effective_at INTEGER NOT NULL CHECK(effective_at>0), league_id TEXT NOT NULL,
 season_id TEXT NOT NULL, division TEXT NOT NULL, franchise_key TEXT NOT NULL,
 tmid_number INTEGER NOT NULL, membership_id TEXT NOT NULL REFERENCES season_roster_memberships(membership_id),
 policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL, expected_generation INTEGER NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN('window','ineligible')), eligible_from TEXT, eligible_through TEXT,
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 source_reference TEXT NOT NULL CHECK(length(source_reference) BETWEEN 1 AND 500),
 PRIMARY KEY(displacement_id,effective_at),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK((decision='window' AND eligible_from IS NOT NULL AND eligible_through IS NOT NULL AND eligible_from<=eligible_through) OR (decision='ineligible' AND eligible_from IS NULL AND eligible_through IS NULL))
);
CREATE TRIGGER displaced_eligibility_guard BEFORE INSERT ON competition_displaced_eligibility_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NEW.roster_revision IS NOT (SELECT revision FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NOT EXISTS(SELECT 1 FROM competition_roster_displacements d JOIN season_roster_memberships m ON m.membership_id=d.displaced_membership_id AND m.league_id=d.league_id AND m.season_id=d.season_id
 JOIN seasons s ON s.league_id=d.league_id AND s.season_id=d.season_id
 JOIN season_division_rosters r ON r.league_id=d.league_id AND r.season_id=d.season_id AND r.revision=NEW.roster_revision
 JOIN season_competition_policies p ON p.league_id=r.league_id AND p.season_id=r.season_id AND p.revision=r.policy_revision
 WHERE d.transaction_id=NEW.displacement_id AND d.league_id=NEW.league_id AND d.season_id=NEW.season_id AND d.division=NEW.division AND d.franchise_key=NEW.franchise_key AND d.displaced_tmid_number=NEW.tmid_number AND d.displaced_membership_id=NEW.membership_id AND d.effective_at<=NEW.effective_at
 AND m.status='active' AND m.left_at IS NULL AND m.tmid_number=NEW.tmid_number AND m.franchise_key=NEW.franchise_key AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>NEW.effective_at)
 AND r.policy_revision=NEW.policy_revision AND json_extract(p.policy_json,'$.eligibility.method')='reviewed_window'
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.displacedPlayers') x WHERE json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key AND json_extract(x.value,'$.displacementId')=NEW.displacement_id AND json_extract(x.value,'$.tmidNumber')=NEW.tmid_number AND json_extract(x.value,'$.membershipId')=NEW.membership_id))
 THEN RAISE(ABORT,'displaced_eligibility_context_changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM competition_displaced_eligibility_reviews WHERE displacement_id=NEW.displacement_id AND effective_at>=NEW.effective_at) THEN RAISE(ABORT,'displaced_eligibility_review_out_of_order') END;
END;
CREATE TRIGGER displaced_eligibility_no_update BEFORE UPDATE ON competition_displaced_eligibility_reviews BEGIN SELECT RAISE(ABORT,'displaced_eligibility_immutable'); END;
CREATE TRIGGER displaced_eligibility_no_delete BEFORE DELETE ON competition_displaced_eligibility_reviews BEGIN SELECT RAISE(ABORT,'displaced_eligibility_immutable'); END;
CREATE TRIGGER displaced_eligibility_generation AFTER INSERT ON competition_displaced_eligibility_reviews BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
