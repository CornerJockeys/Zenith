# Season calendar and fixture generation

## Scope
P0-3 batch 1: additive migration 0021, shared calendar/generator/service, authorized administration and sandbox routes, existing manual fixture compatibility, scheduling list scaling and regression tests. Match timestamps remain separate from original competitive week. This subsystem creates regular-season fixtures; negotiation, postponement authority, availability candidates, reminders, room assignment and playoffs fixture generation are separate work. No production deploy. No league-specific quota, conference name or rivalry rules have been invented or activated.

## Calendar contract
- Stable week key; kind regular, bye, break, playoffs or event. Local date strings YYYY-MM-DD in America/New_York, inclusive start and exclusive end; optional deadlineDate is an exclusive local-midnight boundary within the period. UTC epoch seconds are derived server-side, including DST. Gaps permitted, overlap forbidden.
- Explicit team membership and conference key per division; active franchise required. Regular weeks have default per-team game quotas and optional per-team overrides (0 = bye). Explicit global bye weeks count toward maxByeWeeks; breaks and other nonregular periods do not. No regular fixtures generated in nonregular periods.
- Explicit min/max per opponent pair for same- and cross-conference matchups, aggregate per-team cross-conference match count, minimum unique opponents, maximum bye weeks. Rivalry min/max intersects conference pair bounds; conflicting bounds are rejected as infeasible. No automatic relaxation.
- Current bounded engine permits 2–24 teams, 1–24 periods, up to 8 divisions, at most 240 regular fixtures per division, at most one match per opponent pair per competitive week, max per-team weekly quota min(12, team count minus 1). These are implementation assumptions/limits, not permanent league rules. Home/away counts differ by at most one per team over the season, not necessarily per opponent.
- Deterministic seeded bounded backtracking, 20,000 search nodes, independently validate resulting fixtures. ready / infeasible / search_limit; search_limit is not proof of infeasibility. Alternative seeds may generate alternative valid plans; no guarantee every seed differs. No automatic selection or optimization across seeds.

## Persistence and publication
Calendar revisions append with expectedRevision and confirm:true. Record actor TMID and creation time. The first generated publication locks calendar revisions for the season; deliberately conservative until an audited correction workflow is implemented. Review all divisions before publishing any. Preview is read-only and includes planHash, diagnostics, publishable and blockedBy. Publish recomputes from stored config, seed and revision; requires planHash and confirm:true. A D1 transaction inserts the publication record plus all fixtures; database triggers prevent stale revision, closed-season publication, conflicting manual fixtures, inactive teams and generated fixture identity mutation. One publication per season/division. Same-plan retry returns committed fixtures; differing publication conflicts. Existing manual fixtures block automatic publication for their division rather than being overwritten. Manual fixtures remain supported for legacy seasons; configured regular fixtures must reference a valid regular week, participating division teams and nonzero quota. Full quota auditing of manually constructed schedules is not yet implemented. No destructive regeneration or automatic cancellation. The generated match ID remains stable; schedule proposals change actual start, not roundKey. OriginalCompetitiveWeek is exposed in scheduling reads. Existing list reads no longer create oversized IN clauses.

## Routes
Production Activity requires league-admin authority for:
- GET /api/activity/admin/seasons/{seasonId}/calendar
- POST /api/activity/admin/seasons/{seasonId}/calendar with {expectedRevision,confirm,config}
- POST /api/activity/admin/seasons/{seasonId}/fixtures/preview with {expectedRevision,division,seed}
- POST /api/activity/admin/seasons/{seasonId}/fixtures/publish with {expectedRevision,division,seed,planHash,confirm}
Authenticated read-only calendar: GET /api/activity/seasons/{seasonId}/calendar (week boundaries and published divisions, no unpublished constraint payload).
Sandbox operator routes use same final path segments under /v1/sandbox/seasons/sandbox-weekend, testing operator bearer only, actor TM900001. Seed fixtures first. Existing sandbox seed/new-run creates 2v2 fixtures, so preview/publish a different test division to avoid intentional conflict. Sandbox routes only address that synthetic season. No production Discord side effects.

## Example test configuration
This is a synthetic transport fixture, not a real 3v3 roster or actual Zenith format requirement.
```json
{
  "expectedRevision": 0,
  "confirm": true,
  "config": {
    "weeks": [
      {"key":"week-1","kind":"regular","startDate":"2027-03-07","endDate":"2027-03-14"},
      {"key":"week-2","kind":"regular","startDate":"2027-03-14","endDate":"2027-03-21"}
    ],
    "divisions": [
      {
        "key":"3v3",
        "teams":[{"key":"sandbox-home","conference":"test-a"},{"key":"sandbox-away","conference":"test-b"}],
        "weeklyQuotas":{"week-1":{"default":1},"week-2":{"default":1}},
        "constraints":{
          "sameConference":{"min":0,"max":2},
          "crossConference":{"min":2,"max":2},
          "crossConferenceGames":{"min":2,"max":2},
          "maxByeWeeks":0,"minUniqueOpponents":1,"rivalries":[]
        }
      }
    ]
  }
}
```
Preview with {"expectedRevision":1,"division":"3v3","seed":42}. Confirm planHash, then publish with same values and confirm:true. Verify two unscheduled matches, original weeks, balanced home/away and repeat publication is idempotent. Calendar revision lock prevents rerunning with a different calendar after publication; use a fresh isolated season/database fixture in automated tests, not destructive resets.

## Validation
Run node --test scripts/test-season-calendar.mjs and node scripts/test-match-scheduling.mjs with Node 24. Check Match-Day Workflows runs both, alongside full migrations and existing backend contracts. Covers DST, invalid dates/quotas, bye constraints, deterministic generation, independent plan validation, infeasible and search-limit distinction, stale/hash conflict, atomic rollback, preserved week, idempotency, manual fixture restrictions, sandbox operator denial and >100-match reads. CI initial calendar suite passed at f2190a50959b3177bd40ad8e30922cf3a5fc02a7; subsequent changes require latest head CI verification. No live D1 migration or deployment performed in this batch.

## Remaining P0-3
Activity admin calendar editor/preview UI; full fixture manual plan auditing and import/corrections; scheduling concurrency hardening, authority for team acknowledgements, proposal expiry/postponement and schedule/deadline enforcement; availability integration; notification retry/outbox and deadlines. Keep official fixture creation separate from match-result processing. No production changes until isolated live validation.


## P0-3 batch 2 — Activity administration and guarded negotiations
The Competition tab now mounts a calendar administration screen: select season, load existing revision, edit advanced JSON configuration, explicitly save a new revision, preview a selected division and seed, inspect the full fixture list and per-team diagnostics, then explicitly confirm publication of the exact reviewed hash. Editing the calendar, division or seed invalidates the preview. Published calendar revisions remain locked. This is an initial advanced JSON editor, not the eventual guided calendar form or fixture import/edit UI.

Ordinary team scheduling votes require a real franchise staff assignment; league admin/Operations authority alone cannot impersonate either team. A single TMID cannot supply both acknowledgements, even if assigned to both franchises. Staff retain the separate explicit override route. Proposal creation and resolution check current match state and schedule version inside D1 writes; acknowledgement and resolution are one atomic batch using a per-response action_token (migration 0022). Expired proposals cannot be accepted. Rejecting one proposal preserves other valid alternatives. A committed proposal supersedes the other open proposals. Terminal matches, recorded outcomes, current pending NCP and bilateral played confirmations block scheduling mutation. Staff overrides require reason, confirm:true and expectedScheduleVersion; a stale request cannot overwrite a newer schedule. Match Activity controls reflect these permissions and confirmation. Override can still record a historical positive timestamp; this is intentionally not a normal team proposal.

Remaining: durable notification/audit outbox (existing audit/notification calls are still post-transaction), expiration sweep and deadline enforcement, explicit postponement/correction workflow, guided calendar editing and manual fixture import/audit, availability and reminder integration. No real D1 runtime validation yet. Apply 0021 and 0022 only to zenith-test during next approved sandbox deployment.


## P0-3 batch 3 — administrator assistance, deadlines and delivery
Supersedes batch 2's administrator-only override restriction for team votes. League administrators may explicitly represent either opposing team; ordinary franchise staff may represent their assigned franchise. Two distinct TMIDs remain required for bilateral acceptance, regardless of authority. Operations membership alone does not grant administrator-assisted voting. Existing separately authorized staff override remains a different action. Migration 0023 records vote authority (legacy, franchise, administrator); historical rows are not reclassified. Activity and committed Discord notice identify administrator assistance. Audits for proposals, each response, commit and staff override are written in the same transaction as their mutations.

Configured regular matches expose original and effective play windows and scheduling deadline state. A staff-authorized postponement (POST /api/activity/matches/{matchId}/postpone) requires current schedule version, confirmation, reason and new ET start/end dates with optional exclusive deadline date. It extends the effective window, clears the old official start, supersedes outstanding proposals, preserves original week and match ID and records old start plus actor/reason in migration 0024's append-only history. Regular team proposals must fall inside the effective play window; legacy unconfigured matches retain previous behavior. A staff override remains available for exceptional times. Deadline passage alone flags overdue; it does not apply an NCP or block negotiating a future in-window time. Scheduled-outside-window is visible. Proposal expiry is bounded and retires stale proposals without overwriting official times. Production cron runs the sweep; sandbox uses confirmed operator POST /v1/sandbox/scheduling/maintenance.

Migration 0025 stores schedule notice outbox events in the scheduling transaction. Existing production cron delivers bounded batches, with leases, retry backoff (30 seconds up to one hour), maximum 12 attempts, persisted terminal states and stale-version checks. No configured channel is a recorded skip. Uncertain remote delivery is at-least-once; a crash after Discord accepts a message but before acknowledgement can still duplicate it. Failed-event staff review/retry UI and Discord live validation remain outstanding. Delivery is disabled for sandbox environment; production schedule messages may be delayed until the next cron tick. Active-season overdue unscheduled matches enqueue one notice per version/calendar revision/deadline. Existing match-day check-in notification path is separate and still needs its own retry hardening.

Pure availability candidate helper candidates.js accepts explicit UTC windows, distinct TMIDs, required side counts, duration and step; adjacent windows merge, every counted player must cover the full candidate interval, missing windows remain unknown, results rank by minimum surplus and combined count. No invented availability or eligibility. No persistence, player-entry UI or candidate endpoint yet: older beta documentation expressly excluded availability collection, so reconcile that scope with the later agreed roadmap before implementing collection. Tests cover whole-duration overlap, missing data and duplicate identities.

Testing: prior batch full CI passed at 6215b68c; two-admin approval, postponement and intermediate outbox regression checkpoints passed Match-Day Workflows. Latest code checkpoint must pass all workflows before live acceptance. Apply migrations 0021–0025 to testing only. No production deployment.


## P0-3 batch 4 — saved alternatives and manual drafts
Migration 0026 preserves immutable alternative fixture plans by season/division, calendar revision, seed and SHA-256 plan hash, with label, creating actor and timestamp. Saving recomputes and checks the preview. Restoring retains the exact old fixtures and diagnostics even after calendar revision or generator changes, but publication is disabled unless revalidation matches the current plan. Duplicate saves of the same plan return its existing backup. Limit 100 per season; no automatic deletion. Comparison reports identical and changed oriented fixtures (including changed week or home/away). Activity Competition supports Generate/Preview, Reroll, Save backup, Load backup, Compare and confirmed publication. A reroll is not guaranteed to differ. No automatic choice of optimal plan or cross-division backup comparison.

Migration 0027 keeps incomplete manual fixtures in separate append-only draft revisions, scoped by league. Season, stage, week, division, teams, official time and manual room number may be unassigned. Drafts cannot appear in the official match list, scheduling, recording intake or results. Only publication requires season/week/division/distinct active teams, an editable season and a valid current calendar revision; regular fixtures respect the existing calendar/team/bye rules, duplicate matchups are rejected, optional official time must lie within the configured regular week. Stage defaults to regular on publication. Explicit confirmation and expected draft/calendar revisions guard the atomic insert and audit. Draft ID becomes the stable match ID, with a separate manual_room_number (not a Nadeo activity/internal room ID or ready-room assignment). An optional official time uses schedule version 1 and the scheduling notification outbox. Draft cancellation preserves history and never cancels an official match. Existing direct manual-create route is retained for compatibility. Full manual season quota/conference auditing, bulk import, and audited correction/cancellation of published fixtures remain pending.

Production admin routes GET/POST /api/activity/admin/seasons/{seasonId}/fixtures/backups and POST .../backup-load, .../backup-compare; GET/POST /api/activity/admin/fixtures/drafts and POST .../draft-preview, .../draft-publish, .../draft-cancel. Sandbox equivalents under /v1/sandbox/seasons/sandbox-weekend/fixtures and /v1/sandbox/fixtures; operator token required, synthetic DB only. Draft lists paginated at 100. All controls use explicit admin review. New regression cases cover partial fields, stale revisions, backup comparison/restoration, duplicate/cancelled draft, stable ID, room provenance separation, scheduled publication and outbox entry. No migration deployed yet.

Scope clarification: beta availability collection/team availability screens remain deferred per explicit earlier decision. The reusable pure candidate calculator remains available for a later authorized data integration; no invented roster availability. Prior batch full CI passed at 1f4eeb47. Latest batch requires its own green CI and live validation.


## P0-3 implementation closeout — batch 5
Migration 0028 adds atomic bulk import receipts (up to 100 normalized JSON draft rows per batch, preview hash and confirmed idempotency key), published fixture administration history, optimistic fixture revision and match-day retry lease metadata. Bulk import intentionally creates incomplete drafts; each must be separately validated and published. The season audit checks existing uncancelled regular fixtures against weekly quotas, pair/conference/rivalry limits, opponent diversity and home/away balance, with bounded findings. Audit is advisory, not a destructive repair or a new competition rule.

Published fixture administration allows audited manual-room-number corrections and cancellation, with confirmation, reason, current fixture revision and schedule version. Both actions are conservatively blocked if match evidence, match-day activity, outcome, completion observations, verification snapshot or provider room assignment exists. Cancellation keeps the original fixture and identity, advances schedule version, supersedes open proposals and queues a cancellation notice. No automatic penalty or result change. It is not an Admin Push or result correction. Generated fixture identity cannot be rewritten or automatically replaced; a cancelled generated fixture will show a quota finding, and repairing its opponent/week assignment needs a separately designed audited replacement workflow. Existing manual draft/publication path remains available for unpublished divisions.

Activity Competition now includes bulk draft import, fixture audit, published fixture room/cancel controls, and failed-delivery recovery. These use the existing admin authority and confirmation boundary. Calendar configuration is still advanced JSON (guided calendar editor deferred as UI polish); availability collection is deferred per beta scope, candidate calculator is retained. Full generated calendar corrections/replacement after publication, bulk direct publication, richer staff notification targeting/administration and result correction are not implemented by this milestone.

Match-day check-in prompts now persist before delivery, lease claims, retry failed/interrupted deliveries with bounded backoff and 8-attempt budget, and target only outstanding team confirmations in the existing scheduling channel message. Stale versions, pending NCP, terminal outcomes, both teams responding, and matches outside the 24-hour catch-up window are suppressed. Expired final pending leases become failed for explicit admin recovery. Failed schedule notices and exhausted check-ins are visible in administration and can be requeued with reason/confirmation/audit. This remains at-least-once delivery, not exactly-once. No sandbox Discord delivery. No changes to NCP voting policy.

API extensions under /api/activity/admin/fixtures/ and isolated /v1/sandbox/fixtures/: POST import-preview, import, fixture-list, audit, fixture-action, delivery-retry; GET delivery. All authorized through existing admin/operator routes. Check-in recovery is production cron only, tested with injected delivery. Full live acceptance pending.

P0-3 core implementation scope closed on the feature branch, subject to final CI and sandbox acceptance. Earlier intermediate test run failed because standalone match-day fixture did not apply 0028; corrected and Match-Day Workflows passed at 01044c9a. Final changes require fresh CI. Migrations through 0028 are not deployed. Do not merge PR 25 or deploy production.
