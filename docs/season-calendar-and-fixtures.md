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
