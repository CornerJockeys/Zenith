-- Durable first confirmed clearance checkpoint; grace never silently ends affiliation.
CREATE TABLE competition_reinstatement_clearances (
 displacement_id TEXT PRIMARY KEY REFERENCES competition_roster_displacements(transaction_id),
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, franchise_key TEXT NOT NULL,
 tmid_number INTEGER NOT NULL, policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL,
 personal_review_at INTEGER NOT NULL, cleared_at INTEGER NOT NULL,
 grace_deadline INTEGER, expected_generation INTEGER NOT NULL,
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 FOREIGN KEY(displacement_id,personal_review_at) REFERENCES competition_displaced_eligibility_reviews(displacement_id,effective_at),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(grace_deadline IS NULL OR grace_deadline>=cleared_at)
);
CREATE TABLE competition_roster_reinstatements (
 displacement_id TEXT PRIMARY KEY REFERENCES competition_reinstatement_clearances(displacement_id),
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, franchise_key TEXT NOT NULL,
 tmid_number INTEGER NOT NULL, slot_key TEXT NOT NULL, membership_id TEXT NOT NULL REFERENCES season_roster_memberships(membership_id),
 policy_revision INTEGER NOT NULL, previous_roster_revision INTEGER NOT NULL,new_roster_revision INTEGER NOT NULL,
 personal_review_at INTEGER NOT NULL,effective_at INTEGER NOT NULL,expected_generation INTEGER NOT NULL,
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 FOREIGN KEY(displacement_id,personal_review_at) REFERENCES competition_displaced_eligibility_reviews(displacement_id,effective_at),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,previous_roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(new_roster_revision=previous_roster_revision+1)
);
CREATE TRIGGER reinstatement_clearance_guard BEFORE INSERT ON competition_reinstatement_clearances BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.cleared_at ORDER BY effective_at DESC LIMIT 1)
 OR NEW.roster_revision IS NOT (SELECT revision FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.cleared_at ORDER BY effective_at DESC LIMIT 1)
 OR NOT EXISTS(SELECT 1 FROM competition_roster_displacements d JOIN competition_displaced_eligibility_reviews e ON e.displacement_id=d.transaction_id AND e.effective_at=NEW.personal_review_at
 JOIN season_division_rosters r ON r.league_id=d.league_id AND r.season_id=d.season_id AND r.revision=NEW.roster_revision
 JOIN season_competition_policies p ON p.league_id=r.league_id AND p.season_id=r.season_id AND p.revision=r.policy_revision
 JOIN seasons s ON s.league_id=d.league_id AND s.season_id=d.season_id
 WHERE d.transaction_id=NEW.displacement_id AND d.league_id=NEW.league_id AND d.season_id=NEW.season_id AND d.division=NEW.division AND d.franchise_key=NEW.franchise_key AND d.displaced_tmid_number=NEW.tmid_number
 AND e.policy_revision=NEW.policy_revision AND e.decision='window' AND e.effective_at<=NEW.cleared_at AND r.policy_revision=NEW.policy_revision
 AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>NEW.cleared_at)
 AND json_extract(p.policy_json,'$.rosterManagement.reinstatement.returnMode') IN('automatic_vacancy','staff_reviewed')
 AND NEW.grace_deadline IS CASE WHEN json_extract(p.policy_json,'$.rosterManagement.reinstatement.graceSeconds') IS NULL THEN NULL ELSE NEW.cleared_at+json_extract(p.policy_json,'$.rosterManagement.reinstatement.graceSeconds') END
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.displacedPlayers') x WHERE json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key AND json_extract(x.value,'$.displacementId')=NEW.displacement_id))
 THEN RAISE(ABORT,'reinstatement_context_changed') END;
END;
CREATE TRIGGER roster_reinstatement_guard BEFORE INSERT ON competition_roster_reinstatements BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.previous_roster_revision IS NOT (SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NOT EXISTS(SELECT 1 FROM competition_roster_displacements d JOIN competition_reinstatement_clearances q ON q.displacement_id=d.transaction_id JOIN competition_displaced_eligibility_reviews e ON e.displacement_id=d.transaction_id AND e.effective_at=NEW.personal_review_at
 JOIN season_roster_memberships m ON m.membership_id=d.displaced_membership_id
 JOIN season_division_rosters r ON r.league_id=d.league_id AND r.season_id=d.season_id AND r.revision=NEW.previous_roster_revision
 JOIN season_competition_policies p ON p.league_id=r.league_id AND p.season_id=r.season_id AND p.revision=r.policy_revision
 JOIN seasons s ON s.league_id=d.league_id AND s.season_id=d.season_id
 WHERE d.transaction_id=NEW.displacement_id AND d.league_id=NEW.league_id AND d.season_id=NEW.season_id AND d.division=NEW.division AND d.franchise_key=NEW.franchise_key AND d.displaced_tmid_number=NEW.tmid_number AND d.displaced_membership_id=NEW.membership_id
 AND m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.franchise_key=NEW.franchise_key AND m.tmid_number=NEW.tmid_number AND m.status='active' AND m.left_at IS NULL
 AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>NEW.effective_at)
 AND r.policy_revision=NEW.policy_revision AND r.effective_at<NEW.effective_at AND q.cleared_at<=NEW.effective_at AND e.policy_revision=NEW.policy_revision AND e.effective_at<=NEW.effective_at AND e.decision='window'
 AND json_extract(p.policy_json,'$.slotInheritance.usage')='inherit_slot'
 AND json_extract(p.policy_json,'$.rosterManagement.reinstatement.returnMode') IN('automatic_vacancy','staff_reviewed')
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.displacedPlayers') x JOIN json_each(g.value,'$.slots') z WHERE json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key AND json_extract(x.value,'$.displacementId')=NEW.displacement_id AND json_extract(z.value,'$.slotKey')=NEW.slot_key AND json_type(z.value,'$.membershipId')='null'))
 THEN RAISE(ABORT,'reinstatement_context_changed') END;
END;
CREATE TRIGGER reinstatement_clearance_no_update BEFORE UPDATE ON competition_reinstatement_clearances BEGIN SELECT RAISE(ABORT,'reinstatement_immutable'); END;
CREATE TRIGGER reinstatement_clearance_no_delete BEFORE DELETE ON competition_reinstatement_clearances BEGIN SELECT RAISE(ABORT,'reinstatement_immutable'); END;
CREATE TRIGGER roster_reinstatement_no_update BEFORE UPDATE ON competition_roster_reinstatements BEGIN SELECT RAISE(ABORT,'reinstatement_immutable'); END;
CREATE TRIGGER roster_reinstatement_no_delete BEFORE DELETE ON competition_roster_reinstatements BEGIN SELECT RAISE(ABORT,'reinstatement_immutable'); END;
CREATE TRIGGER reinstatement_clearance_generation AFTER INSERT ON competition_reinstatement_clearances BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
