import {isObservationOnly} from "./recorder-journal-parser.js";
// Deliberately empty until live scoring acceptance. Enabling configuration alone
// cannot authorize an unvalidated parser. A reviewed code change must approve one.
export const AUTO_ACCEPTED_PARSERS=Object.freeze([]);
export function automaticDeploymentEnabled(env){
 return (env?.ZENITH_COMPETITION_ENVIRONMENT??"production")==="production"&&env?.ZENITH_AUTO_PUBLICATION_ENABLED==="true";
}
export function automaticPublicationBlockers({match,snapshot,current,fresh,completion,confirmations=[],receipts=[],now,leagueEnabled,acceptedParsers=AUTO_ACCEPTED_PARSERS}){
 const blockers=[],add=code=>blockers.push(code);
 if(leagueEnabled!==true)add("automatic_league_disabled");
 if(!acceptedParsers.length)add("automatic_no_accepted_parser");
 if(!match||match.status!=="scheduled"||match.season_status!=="active"||!Number.isSafeInteger(match.scheduled_start_at)||match.scheduled_start_at>now||match.published||match.outcome||match.ncp_pending)add("automatic_match_not_publishable");
 if(!completion||completion.schedule_version!==match?.schedule_version||!Number.isSafeInteger(completion.completed_at)||!Number.isSafeInteger(completion.window_seconds)||completion.completed_at+completion.window_seconds>=now)add("automatic_completion_window_open_or_unknown");
 const home=match?.home_team_key,away=match?.away_team_key;
 const h=confirmations.find(c=>c.team_key===home&&c.response==="played"),a=confirmations.find(c=>c.team_key===away&&c.response==="played");
 if(!h||!a||!h.actor_tmid_number||!a.actor_tmid_number||h.actor_tmid_number===a.actor_tmid_number)add("automatic_bilateral_confirmation_missing");
 const rules=snapshot?.rules??{};
 if(snapshot?.resolution?.locked!==true||snapshot.match?.scheduleVersion!==match?.schedule_version||snapshot.match?.scheduledStartAt!==match?.scheduled_start_at||rules.strictParticipantIdentity!==true||
 !snapshot.expectedRoom?.serverLogin||!["ready","closed"].includes(snapshot.expectedRoom.status)||rules.formatKnown!==true||
 !["enforceEligibility","enforceUsage","enforceSkillDivisions"].every(k=>typeof rules[k]==="boolean")||
 rules.enforceEligibility&&rules.playerEligibilityKnown!==true||rules.enforceUsage&&rules.usageKnown!==true||rules.enforceSkillDivisions&&!snapshot.match?.skillDivision||
 snapshot.resolution?.unresolved?.length)add("automatic_locked_config_incomplete");
 if(!current||current.status!=="pass"||current.staff_inbox_item_id||current.config_version!==snapshot?.version||current.input_revision!==match?.verification_input_revision||
 fresh?.status!=="pass"||fresh.inputRevision!==current?.input_revision||!fresh.primarySubmissionId)add("automatic_clean_case_required");
 const credited=new Set(fresh?.reconciliation?.creditedSubmissionIds??[]);
 const candidates=receipts.filter(r=>credited.has(r.submission_id));
 if(receipts.some(r=>r.receipt_schedule_version!==match?.schedule_version||r.status!=="parsed"||!r.raw_archived_at||!r.raw_object_key)||!candidates.length)add("automatic_receipt_scope_or_archive_unconfirmed");
 if(!candidates.some(r=>r.credited_franchise_key===home&&candidates.some(q=>q.credited_franchise_key===away&&q.submitting_tmid_number!==r.submitting_tmid_number)))add("automatic_independent_quorum_missing");
 if(candidates.some(r=>!acceptedParsers.includes(r.parser_version)||isObservationOnly({format:r.parser_version})))add("automatic_parser_not_accepted");
 if(!candidates.some(r=>r.submission_id===fresh?.primarySubmissionId))add("automatic_source_unconfirmed");
 return [...new Set(blockers)];
}
