-- Immutable point-in-time reconciliation plans. No official balance or rating
-- can be read from this table; promotion requires an authoritative adapter.
CREATE VIEW scrim_economy_reconciliation_sources AS
 SELECT s.league_id,s.season_id,s.scrim_id,
 json_object('scrimId',s.scrim_id,'status',s.status,'policy',s.policy,'queueKey',s.queue_key,'createdAt',s.created_at,'closedAt',s.closed_at,'evidenceRevision',s.evidence_revision,
 'planSha256',b.plan_sha256,'validityRevision',b.revision,'ratingAllowed',v.rating_allowed,'eligibilityPoints',v.eligibility_points,'validityEnabled',v.enabled,'startedAt',a.started_at,
 'acceptedSha256',r.result_sha256,'acceptedObjectKey',r.result_object_key,'verifiedAt',r.verified_at,
 'holdRevision',h.revision,'reviewSuccessorSha256',z.result_sha256,'originalReviewSha256',COALESCE((SELECT result_sha256 FROM scrim_scoring_reviews r0 WHERE r0.league_id=s.league_id AND r0.scrim_id=s.scrim_id),(SELECT result_sha256 FROM scrim_development_reviews r0 WHERE r0.league_id=s.league_id AND r0.scrim_id=s.scrim_id)),
 'eloSourceSha256',e.result_sha256,'eloEvidenceRevision',e.evidence_revision,'eloClosedAt',e.closed_at,'eloPolicyRevision',e.policy_revision,'eloAppliedAt',e.applied_at,'eloRoundCount',e.round_count,
 'pointSourceSha256',p.result_sha256,'pointEvidenceRevision',p.evidence_revision,'pointClosedAt',p.closed_at,'pointAppliedAt',p.applied_at,'points',p.points,'pointParticipants',p.participant_count,
 'pointLedgerCount',(SELECT count(*) FROM scrim_point_ledger l WHERE l.league_id=s.league_id AND l.scrim_id=s.scrim_id)) AS source_json
 FROM scrim_intake_sessions s
 LEFT JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 LEFT JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 LEFT JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id
 LEFT JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 LEFT JOIN current_competition_correction_holds h ON h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id
 LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
 LEFT JOIN scrim_elo_applications e ON e.league_id=s.league_id AND e.scrim_id=s.scrim_id
 LEFT JOIN scrim_point_applications p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id;
CREATE VIEW scrim_economy_reconciliation_context AS SELECT s.league_id,s.season_id,
 json_object('sessions',json((SELECT json_group_array(json(source_json)) FROM (SELECT source_json FROM scrim_economy_reconciliation_sources x WHERE x.league_id=s.league_id AND x.season_id=s.season_id ORDER BY scrim_id LIMIT 501))),
 'seeds',json((SELECT json_group_array(json(seed_json)) FROM (SELECT json_object('tmidNumber',l.tmid_number,'effectiveAt',l.effective_at,'policyRevision',l.policy_revision,'rating',l.rating,'provisional',l.provisional) AS seed_json FROM scrim_elo_ledger l WHERE l.league_id=s.league_id AND l.season_id=s.season_id AND l.entry_kind='seed' ORDER BY l.tmid_number LIMIT 1001))),
 'policies',json((SELECT json_group_array(json(policy_json)) FROM (SELECT json_object('revision',p.revision,'effectiveAt',p.effective_at,'policy',json(p.policy_json)) AS policy_json FROM scrim_elo_policies p WHERE p.league_id=s.league_id AND p.season_id=s.season_id ORDER BY p.revision LIMIT 201)))) AS source_context
 FROM seasons s;
CREATE TABLE scrim_economy_reconciliation_runs(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),expected_generation INTEGER NOT NULL,
 source_context TEXT NOT NULL CHECK(json_valid(source_context) AND length(source_context)<=500000),plan_json TEXT NOT NULL CHECK(json_valid(plan_json) AND length(plan_json)<=500000 AND json_type(plan_json,'$.promotionAllowed') IS 'false'),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id,revision),UNIQUE(league_id,season_id,actor_tmid_number,preview_sha256),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER scrim_economy_reconciliation_guard BEFORE INSERT ON scrim_economy_reconciliation_runs BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT max(revision) FROM scrim_economy_reconciliation_runs r WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id),0)
 OR NOT EXISTS(SELECT 1 FROM scrim_economy_reconciliation_context c WHERE c.league_id=NEW.league_id AND c.season_id=NEW.season_id AND c.source_context=NEW.source_context)
 OR json_array_length(NEW.source_context,'$.sessions')>500 OR json_array_length(NEW.source_context,'$.seeds')>1000 OR json_array_length(NEW.source_context,'$.policies')>200
 THEN RAISE(ABORT,'economy_reconciliation_context_changed') END;
END;
CREATE TRIGGER scrim_economy_reconciliation_no_update BEFORE UPDATE ON scrim_economy_reconciliation_runs BEGIN SELECT RAISE(ABORT,'economy_reconciliation_immutable'); END;
CREATE TRIGGER scrim_economy_reconciliation_no_delete BEFORE DELETE ON scrim_economy_reconciliation_runs BEGIN SELECT RAISE(ABORT,'economy_reconciliation_immutable'); END;
