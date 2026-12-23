-- Link an explicitly selected finalized predecessor to exactly one successor.
-- The existing unconditional season-closing insert lock is NOT removed.
CREATE TABLE season_rating_carry_forward_links(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,source_season_id TEXT NOT NULL,
 source_revision INTEGER NOT NULL CHECK(source_revision=1),
 settlement_sha256 TEXT NOT NULL CHECK(length(settlement_sha256)=64 AND settlement_sha256 NOT GLOB '*[^0-9a-f]*'),
 target_starts_at INTEGER NOT NULL CHECK(target_starts_at>0),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id),UNIQUE(league_id,source_season_id),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,source_season_id,source_revision) REFERENCES season_closing_records(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(source_season_id<>season_id)
);
CREATE TRIGGER season_carry_forward_link_guard BEFORE INSERT ON season_rating_carry_forward_links BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_closing_records c JOIN seasons old ON old.league_id=c.league_id AND old.season_id=c.season_id
 JOIN seasons next ON next.league_id=c.league_id AND next.season_id=NEW.season_id
 JOIN league_admins a ON a.league_id=c.league_id AND a.tmid_number=NEW.actor_tmid_number
 JOIN player_records admin ON admin.league_id=a.league_id AND admin.tmid_number=a.tmid_number
 JOIN season_rating_opening_policies p ON p.league_id=next.league_id AND p.season_id=next.season_id AND p.revision=1
 WHERE c.league_id=NEW.league_id AND c.season_id=NEW.source_season_id AND c.revision=NEW.source_revision
 AND c.settlement_sha256=NEW.settlement_sha256 AND c.finalized_at<=NEW.recorded_at
 AND c.source_generation=COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=c.league_id),0)
 AND old.status IN('closed','archived') AND old.ends_at=c.cutoff_at
 AND next.status IN('planned','registration','active') AND next.starts_at=NEW.target_starts_at AND next.starts_at>=c.cutoff_at
 AND (next.ends_at IS NULL OR next.ends_at>NEW.recorded_at) AND p.recorded_at<=NEW.recorded_at
 AND admin.membership_status='active' AND a.status='active'
 AND NOT EXISTS(SELECT 1 FROM seasons z WHERE z.league_id=next.league_id AND z.season_id<>next.season_id AND z.status IN('closed','archived') AND z.ends_at>c.cutoff_at AND z.ends_at<=next.starts_at))
 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.source_season_id)
 OR EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.source_season_id)
 THEN RAISE(ABORT,'season_carry_forward_context_changed') END;
END;
CREATE TRIGGER season_carry_forward_link_no_update BEFORE UPDATE ON season_rating_carry_forward_links BEGIN SELECT RAISE(ABORT,'season_carry_forward_immutable'); END;
CREATE TRIGGER season_carry_forward_link_no_delete BEFORE DELETE ON season_rating_carry_forward_links BEGIN SELECT RAISE(ABORT,'season_carry_forward_immutable'); END;
-- Preserve every existing first-placement guard; only the new named source
-- uses the separately guarded, exact closing-record provenance path.
DROP TRIGGER season_rating_seed_guard;
CREATE TRIGGER season_rating_seed_guard BEFORE INSERT ON season_rating_seeds WHEN json_extract(NEW.evidence_json,'$.source') IS NOT 'season_closing_carry_forward' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN player_records r ON r.league_id=s.league_id AND r.tmid_number=NEW.tmid_number
 JOIN season_rating_opening_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=NEW.policy_revision
 JOIN league_admins a ON a.league_id=s.league_id AND a.tmid_number=NEW.actor_tmid_number
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('registration','active')
 AND (s.ends_at IS NULL OR s.ends_at>NEW.recorded_at) AND p.recorded_at<=NEW.recorded_at
 AND r.membership_status='active' AND a.status='active'
 AND lower(r.tm_account_id)=json_extract(NEW.evidence_json,'$.accountId')
 AND json_extract(NEW.evidence_json,'$.source')='tmio_staff_reviewed'
 AND json_type(NEW.evidence_json,'$.observedAt')='integer'
 AND json_extract(NEW.evidence_json,'$.observedAt') BETWEEN NEW.recorded_at-json_extract(p.placement_json,'$.maxEvidenceAgeDays')*86400 AND NEW.recorded_at
 AND json_extract(NEW.preview_json,'$.status')='candidate'
 AND json_extract(NEW.preview_json,'$.candidate.rating')=NEW.rating
 AND json_extract(NEW.preview_json,'$.candidate.salaryHalfUnits')=NEW.salary_half_units
 AND json_extract(NEW.preview_json,'$.asOf')=NEW.recorded_at
 )
 OR EXISTS(SELECT 1 FROM player_salary_history h WHERE h.league_id=NEW.league_id AND h.tmid_number=NEW.tmid_number)
 OR EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.tmid_number=NEW.tmid_number)
 OR EXISTS(SELECT 1 FROM season_rating_seeds x WHERE x.league_id=NEW.league_id AND x.tmid_number=NEW.tmid_number)
 THEN RAISE(ABORT,'season_rating_seed_conflict') END;
END;

CREATE TRIGGER season_rating_seed_carry_forward_guard BEFORE INSERT ON season_rating_seeds WHEN json_extract(NEW.evidence_json,'$.source')='season_closing_carry_forward' BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM season_rating_carry_forward_links l
 JOIN season_closing_records c ON c.league_id=l.league_id AND c.season_id=l.source_season_id AND c.revision=l.source_revision
 JOIN seasons old ON old.league_id=c.league_id AND old.season_id=c.season_id
 JOIN seasons next ON next.league_id=l.league_id AND next.season_id=l.season_id
 JOIN player_records player ON player.league_id=l.league_id AND player.tmid_number=NEW.tmid_number
 JOIN season_registrations reg ON reg.league_id=l.league_id AND reg.season_id=l.season_id AND reg.tmid_number=NEW.tmid_number
 JOIN league_admins a ON a.league_id=l.league_id AND a.tmid_number=NEW.actor_tmid_number
 JOIN player_records admin ON admin.league_id=a.league_id AND admin.tmid_number=a.tmid_number
 JOIN season_rating_opening_policies p ON p.league_id=l.league_id AND p.season_id=l.season_id AND p.revision=NEW.policy_revision
 JOIN json_each(c.settlement_json,'$.rows') j
 WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id
 AND c.settlement_sha256=l.settlement_sha256 AND c.finalized_at<=l.recorded_at AND l.recorded_at<=NEW.recorded_at
 AND c.source_generation=COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=c.league_id),0)
 AND old.status IN('closed','archived') AND old.ends_at=c.cutoff_at
 AND next.status IN('registration','active') AND next.starts_at=l.target_starts_at AND next.starts_at>=c.cutoff_at
 AND (next.ends_at IS NULL OR next.ends_at>NEW.recorded_at) AND p.recorded_at<=NEW.recorded_at
 AND player.membership_status='active' AND reg.status='active' AND admin.membership_status='active' AND a.status='active'
 AND json_extract(j.value,'$.tmidNumber')=NEW.tmid_number AND json_extract(j.value,'$.status')='candidate'
 AND json_extract(j.value,'$.closingRating')=NEW.rating AND json_extract(j.value,'$.closingSalaryHalfUnits')=NEW.salary_half_units
 AND json_extract(j.value,'$.rollover.openingRating')=NEW.rating AND json_extract(j.value,'$.rollover.openingSalaryHalfUnits')=NEW.salary_half_units
 AND json_extract(j.value,'$.rollover.scrimsPlayed')=0 AND json_extract(j.value,'$.rollover.matchesPlayed')=0
 AND json_extract(NEW.evidence_json,'$.sourceSeasonId')=l.source_season_id AND json_extract(NEW.evidence_json,'$.sourceRevision')=l.source_revision
 AND json_extract(NEW.evidence_json,'$.settlementSha256')=l.settlement_sha256 AND json_extract(NEW.evidence_json,'$.tmidNumber')=NEW.tmid_number
 AND json_extract(NEW.evidence_json,'$.cutoffAt')=c.cutoff_at
 AND json_extract(NEW.preview_json,'$.schema')='zenith.season-carry-forward-preview.v1'
 AND json_extract(NEW.preview_json,'$.status')='candidate' AND json_extract(NEW.preview_json,'$.asOf')=NEW.recorded_at
 AND json_extract(NEW.preview_json,'$.candidate.rating')=NEW.rating AND json_extract(NEW.preview_json,'$.candidate.salaryHalfUnits')=NEW.salary_half_units
 AND NOT EXISTS(SELECT 1 FROM seasons z WHERE z.league_id=next.league_id AND z.season_id<>next.season_id AND z.status IN('closed','archived') AND z.ends_at>c.cutoff_at AND z.ends_at<=next.starts_at)
 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=l.league_id AND h.season_id=l.source_season_id)
 AND NOT EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=l.league_id AND h.season_id=l.source_season_id)
 AND NOT EXISTS(SELECT 1 FROM player_salary_history h WHERE h.league_id=l.league_id AND h.tmid_number=NEW.tmid_number AND (h.season_id=l.season_id OR (h.season_id<>l.source_season_id AND h.effective_at>=c.cutoff_at)))
 AND NOT EXISTS(SELECT 1 FROM scrim_elo_ledger e WHERE e.league_id=l.league_id AND e.tmid_number=NEW.tmid_number AND e.season_id=l.season_id)
 AND NOT EXISTS(SELECT 1 FROM season_rating_seeds e WHERE e.league_id=l.league_id AND e.tmid_number=NEW.tmid_number AND (e.season_id=l.season_id OR (e.season_id<>l.source_season_id AND e.recorded_at>=c.cutoff_at)))
 )
 THEN RAISE(ABORT,'season_carry_forward_context_changed') END;
END;
