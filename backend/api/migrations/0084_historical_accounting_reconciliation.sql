-- Historical comparison and explicit reviewed reconciliation, never a retroactive
-- clearance, new sanction, salary assignment or cap enforcement decision.
CREATE VIEW historical_accounting_context AS
 SELECT e.league_id,e.season_id,'match' AS target_kind,e.match_id AS target_key,
 json_object('eventId',e.event_id,'sourceId',e.source_id,'sourceKind',e.source_kind,'sourceContext',json(c.source_context),
 'holdRevision',h.revision,'replacementId',r.replacement_id,'withdrawalId',w.proposal_id,
 'creditCases',json((SELECT json_group_array(json(v)) FROM (SELECT json_object('suspensionId',t.suspension_id,'tmidNumber',s.tmid_number,'requiredMatches',t.required_matches,'countNcp',t.count_ncp,'recordedAt',x.recorded_at,'releaseAt',l.released_at,
 'servedMatches',(SELECT count(*) FROM competition_suspension_match_credits y WHERE y.league_id=t.league_id AND y.suspension_id=t.suspension_id),
 'disputedCredits',(SELECT count(*) FROM competition_suspension_match_credits y WHERE y.league_id=t.league_id AND y.suspension_id=t.suspension_id AND (EXISTS(SELECT 1 FROM current_competition_correction_holds a WHERE a.league_id=y.league_id AND a.target_kind='match' AND a.target_id=y.match_id) OR EXISTS(SELECT 1 FROM current_match_result_replacements a WHERE a.event_id=y.event_id))),
 'reinstatements',json((SELECT json_group_array(json(q)) FROM (SELECT json_object('displacementId',z.displacement_id,'effectiveAt',z.effective_at,'rosterRevision',z.new_roster_revision) q FROM competition_roster_reinstatements z WHERE z.league_id=e.league_id AND z.season_id=e.season_id AND z.tmid_number=s.tmid_number ORDER BY z.effective_at,z.displacement_id LIMIT 101))),
 'clearances',json((SELECT json_group_array(json(q)) FROM (SELECT json_object('displacementId',z.displacement_id,'clearedAt',z.cleared_at,'personalReviewAt',z.personal_review_at) q FROM competition_reinstatement_clearances z WHERE z.league_id=e.league_id AND z.season_id=e.season_id AND z.tmid_number=s.tmid_number ORDER BY z.cleared_at,z.displacement_id LIMIT 101)))) v
 FROM competition_suspension_match_credits x JOIN competition_suspension_match_terms t ON t.league_id=x.league_id AND t.suspension_id=x.suspension_id JOIN competition_suspensions s ON s.league_id=t.league_id AND s.suspension_id=t.suspension_id LEFT JOIN competition_suspension_releases l ON l.league_id=t.league_id AND l.suspension_id=t.suspension_id
 WHERE x.league_id=e.league_id AND x.event_id=e.event_id ORDER BY t.suspension_id LIMIT 101))),
 'eligibilityReviews',json((SELECT json_group_array(json(v)) FROM (SELECT json_object('franchiseKey',q.franchise_key,'slotKey',q.slot_key,'epochRevision',q.epoch_revision,'effectiveAt',q.effective_at,'recordedAt',q.recorded_at,'tmidNumber',q.reviewed_tmid_number,'decision',q.decision,'eligibleFrom',q.eligible_from,'eligibleThrough',q.eligible_through,'sourceReference',q.source_reference,'policyRevision',q.policy_revision,'rosterRevision',q.roster_revision) v
 FROM competition_eligibility_reviews q WHERE q.league_id=e.league_id AND q.season_id=e.season_id AND q.division=e.fixture_division AND q.franchise_key IN(e.home_team_key,e.away_team_key) AND q.effective_at<=e.scheduled_start_at ORDER BY q.franchise_key,q.slot_key,q.epoch_revision,q.effective_at LIMIT 501)))) AS source_context
 FROM league_competition_events e JOIN competition_correction_context c ON c.league_id=e.league_id AND c.target_kind='match' AND c.target_id=e.match_id LEFT JOIN current_competition_correction_holds h ON h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id LEFT JOIN current_match_result_replacements r ON r.event_id=e.event_id LEFT JOIN ncp_withdrawal_decisions w ON w.event_id=e.event_id WHERE e.scope_origin='at_source' AND (SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1
 UNION ALL
 SELECT s.league_id,s.season_id,'salary',json_array(s.season_id,s.calendar_revision,s.week_key),
 json_object('calendarRevision',s.calendar_revision,'weekKey',s.week_key,'weekStartsAt',s.week_starts_at,'weekEndsAt',s.week_ends_at,'cutoffAt',s.cutoff_at,'cutoffLocal',s.cutoff_local,'createdAt',s.created_at,'entryCount',s.entry_count,'calendarCreatedAt',c.created_at,
 'entries',json((SELECT json_group_array(json(v)) FROM (SELECT json_object('tmidNumber',e.tmid_number,'salaryRevision',e.salary_revision,'salaryHalfUnits',h.salary_half_units,'effectiveAt',h.effective_at) v FROM weekly_salary_snapshot_entries e JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision WHERE e.league_id=s.league_id AND e.season_id=s.season_id AND e.calendar_revision=s.calendar_revision AND e.week_key=s.week_key ORDER BY e.tmid_number LIMIT 1001))),
 'history',json((SELECT json_group_array(json(v)) FROM (SELECT json_object('tmidNumber',h.tmid_number,'salaryRevision',h.revision,'salaryHalfUnits',h.salary_half_units,'effectiveAt',h.effective_at,'recordedAt',h.recorded_at) v FROM player_salary_history h WHERE h.league_id=s.league_id AND h.season_id=s.season_id AND h.effective_at<=s.week_starts_at ORDER BY h.tmid_number,h.revision LIMIT 2001))))
 FROM weekly_salary_snapshots s JOIN season_calendar_revisions c ON c.league_id=s.league_id AND c.season_id=s.season_id AND c.revision=s.calendar_revision;
CREATE TABLE historical_accounting_reviews(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,target_kind TEXT NOT NULL CHECK(target_kind IN('match','salary')),target_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),expected_generation INTEGER NOT NULL,source_context TEXT NOT NULL CHECK(json_valid(source_context) AND length(source_context)<=500000),
 assessment_json TEXT NOT NULL CHECK(json_valid(assessment_json) AND length(assessment_json)<=500000 AND json_type(assessment_json,'$.promotionAllowed') IS 'false'),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,target_kind,target_key,revision),UNIQUE(league_id,target_kind,target_key,actor_tmid_number,preview_sha256),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER historical_accounting_review_guard BEFORE INSERT ON historical_accounting_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT max(revision) FROM historical_accounting_reviews r WHERE r.league_id=NEW.league_id AND r.target_kind=NEW.target_kind AND r.target_key=NEW.target_key),0)
 OR NOT EXISTS(SELECT 1 FROM historical_accounting_context c WHERE c.league_id=NEW.league_id AND c.season_id=NEW.season_id AND c.target_kind=NEW.target_kind AND c.target_key=NEW.target_key AND c.source_context=NEW.source_context)
 OR (NEW.target_kind='match' AND (json_array_length(NEW.source_context,'$.creditCases')>100 OR json_array_length(NEW.source_context,'$.eligibilityReviews')>500 OR EXISTS(SELECT 1 FROM json_each(NEW.source_context,'$.creditCases') j WHERE json_array_length(j.value,'$.clearances')>100 OR json_array_length(j.value,'$.reinstatements')>100)))
 OR (NEW.target_kind='salary' AND (json_array_length(NEW.source_context,'$.entries')>1000 OR json_array_length(NEW.source_context,'$.history')>2000))
 THEN RAISE(ABORT,'historical_accounting_context_changed') END;
END;
CREATE TRIGGER historical_accounting_review_no_update BEFORE UPDATE ON historical_accounting_reviews BEGIN SELECT RAISE(ABORT,'historical_accounting_immutable'); END;
CREATE TRIGGER historical_accounting_review_no_delete BEFORE DELETE ON historical_accounting_reviews BEGIN SELECT RAISE(ABORT,'historical_accounting_immutable'); END;
