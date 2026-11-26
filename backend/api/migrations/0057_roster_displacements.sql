-- Permanent replacement journal; no original roster or affiliation is deleted.
CREATE TABLE competition_roster_displacements (
 transaction_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, season_id TEXT NOT NULL,
 division TEXT NOT NULL, franchise_key TEXT NOT NULL, active_slot_key TEXT NOT NULL, substitute_slot_key TEXT NOT NULL,
 displaced_membership_id TEXT NOT NULL, replacement_membership_id TEXT NOT NULL,
 displaced_tmid_number INTEGER NOT NULL, replacement_tmid_number INTEGER NOT NULL,
 policy_revision INTEGER NOT NULL, previous_roster_revision INTEGER NOT NULL, new_roster_revision INTEGER NOT NULL,
 expected_generation INTEGER NOT NULL, effective_at INTEGER NOT NULL, actor_tmid_number INTEGER NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,previous_roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(displaced_membership_id) REFERENCES season_roster_memberships(membership_id),
 FOREIGN KEY(replacement_membership_id) REFERENCES season_roster_memberships(membership_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(new_roster_revision=previous_roster_revision+1 AND displaced_tmid_number<>replacement_tmid_number)
);
CREATE TRIGGER roster_displacement_guard BEFORE INSERT ON competition_roster_displacements BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.previous_roster_revision IS NOT (SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1)
 OR NOT EXISTS(SELECT 1 FROM season_competition_policies p JOIN seasons s ON s.league_id=p.league_id AND s.season_id=p.season_id WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision AND s.status='active' AND json_extract(p.policy_json,'$.rosterManagement.reinstatement.allowPermanentReplacement')=1 AND json_extract(p.policy_json,'$.rosterManagement.suspensionCapacityRelief')=1)
 OR NOT EXISTS(SELECT 1 FROM season_roster_memberships m WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.franchise_key=NEW.franchise_key AND m.membership_id=NEW.displaced_membership_id AND m.tmid_number=NEW.displaced_tmid_number AND m.status='active' AND m.left_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM season_roster_memberships m WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.franchise_key=NEW.franchise_key AND m.membership_id=NEW.replacement_membership_id AND m.tmid_number=NEW.replacement_tmid_number AND m.status='active' AND m.left_at>NEW.effective_at)
 THEN RAISE(ABORT,'roster_displacement_context_changed') END;
END;
CREATE TRIGGER roster_displacement_no_update BEFORE UPDATE ON competition_roster_displacements BEGIN SELECT RAISE(ABORT,'roster_displacement_immutable'); END;
CREATE TRIGGER roster_displacement_no_delete BEFORE DELETE ON competition_roster_displacements BEGIN SELECT RAISE(ABORT,'roster_displacement_immutable'); END;
