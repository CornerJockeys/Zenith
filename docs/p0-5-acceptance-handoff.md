# P0-5 — Match processing and verification: acceptance and handoff

## Status at implementation closeout

The backend, bot-facing submission notices and Activity verification controls have been developed on draft PR #25, feature/p0-1-r2-recording-intake. No production merge/deploy or remote migration is authorized by this document. The previous batch 7a commit 0416a117d505484bcbbeaab26df8853bc37260f7 passed all six workflows. The final batch 7b commit 5ae07b07e7a7d7e677b7f84908350622115c2a1c passed all six workflows. P0-5 implementation foundation is closed; live acceptance remains open. Implementation foundation and production acceptance are separate milestones.

| Batch | Delivered foundation |
|---|---|
| 1 | Independent authenticated opposing-team evidence; raw and derived integrity; reconciliation and revision history |
| 2 | Reviewed immutable match configuration, explicit normal publication and Admin Push |
| 3a–3d | Recorder journal intake, contextual classification, observed performance reconstruction and cross-format diagnostic |
| 4a–4b | Reviewed match-effective permissions, stable player identity, expected room snapshot and room observations |
| 5a–5c | Receipt and archive audit, schedule-specific completion/deadlines, submission state and bounded reminders |
| 6 | Revision-specific staff actions, case reopening and post-publication review |
| 7a–7b | Dormant automatic execution policy, atomic guards, durable attempt queue and regression handoff |

Zenith scope: official 2v2, three rostered players per franchise per skill division; two racers per franchise per scoring round. Generic infrastructure may still parse other formats. Division-specific roster capacity, substitution rules, eligibility/usage policy and actual event-derived calculation are not completed by P0-5.

## Mandatory safety invariants

- Preserve original bytes and every independent receipt, including identical hashes; never equate identical content with independence.
- Raw warmups and interrupted rounds are evidence, not scoring rounds. Unknown participation, timing and DNF are not fabricated.
- Recorder journal v1–v3 observation formats are not publishable, including Admin Push. Legacy current-run timing and warmup interpretation need acceptance; cross-format diagnostics do not grant quorum.
- Only authenticated distinct submitters representing opposing franchises can satisfy independent quorum. Prior-schedule evidence cannot satisfy current quorum. Unscoped legacy receipts retain old manual compatibility, not automatic eligibility.
- Completion must be independently established; neither the recorder stopping nor teams confirming played establishes the finish timestamp. The default window is 300 seconds; exactly the deadline is within the window. Corrections preserve history.
- Staff resolution must reference the current case/input revision; it cannot alter machine verdict, raw evidence or publication.
- Published results are immutable. A conflict after publication creates review work, not a silent scoreboard rewrite.
- Automatic mode requires deployment switch, league opt-in, approved code parser, clean locked snapshot and current schedule, bilateral confirmations, elapsed completion window, integrity-verified independent evidence and active atomic attempt lease. Previously escalated cases stay manual. No automated override.
- The approved parser list is empty. Sandbox automatic publication and Discord notices remain disabled.

## Automated regression and review

Run the complete existing Check Match-Day Workflows and other five PR workflows at the final head. In particular, test-verification-revisions.mjs exercises actual SQLite migrations, authenticated receipts, raw and derived integrity, reconciliation, configuration snapshots, permission inputs, room changes, completion, reminders, staff review and explicit publication. Batch 7 tests exercise dormant-switch behavior, hypothetical policy readiness, lease expiry/backoff, publication immutability and rejected invalid automatic writes. This does not demonstrate successful real-parser automatic publication. Do not substitute synthetic policy acceptance for production readiness.

## Isolated deployment and live acceptance (P0-10; no actions executed here)

Follow [sandbox-testing-runbook.md](sandbox-testing-runbook.md). Confirm final SHA and green CI; review pending migrations through 0040. Apply only to the isolated zenith-test D1 using the testing environment; verify TEST_CONTROL_DB and TEST_RECORDINGS_BUCKET, no production bindings or secrets, no production cron or Discord delivery. Deploy only with --env testing when explicitly authorized. Record actual deployed SHA and migration results.

- [ ] Openplanet compile and real four-racer 2v2 capture with MLFeed dependencies. Verify both team identities, room login, early departure after finish, slower-than-best finish, ties, warmups with full field, interruptions, respawns, DNF/elimination, same-map restarts, repeat maps, podium/team scoring and current-run timing against actual Competition Tool results. Confirm unknowns remain unknown.
- [ ] Independently submitted opposing recordings: local SHA/length, private R2 read-back, retries, same UUID conflicting bytes, corrupt/missing objects, interrupted pointer writes, consent and revocation. Confirm audit trail and no duplicated receipts from retries.
- [ ] Verify schedule, roster and room identity against the correct historical fixture; reschedule and correction invalidate stale input; prior receipts retained. Actual division roster, permissions, scoring mode and substitution rules must be configured.
- [ ] Validate real D1 transaction semantics and R2 concurrency: stale revisions, simultaneous submissions and publication attempts, expiry of scheduler lease, duplicate prevention and published object read-back. Confirm no automated activity while disabled.
- [ ] Staff Activity authentication and permission controls; case claim/release, resolve/reopen on evidence change, stale decisions rejected, post-publication conflict leaves original unchanged. Test normal explicit publication and permitted Admin Push only on synthetic accepted evidence. No recorder observation-only override.
- [ ] Commission notifications in an explicitly approved isolated environment or mock adapter; confirm missing-team routing, no duplicate normal notices and no sandbox production pings.
- [ ] Test accepted parser end-to-end in a reviewed code release before any automatic enablement. Confirm exact scoring, approved format and room semantics, strict historical permissions and result integrity. Exercise positive and negative automatic paths, concurrent attempts and late conflicting evidence. Review time-window wait and manual-after-escalation policy with Operations. Keep both switches off until signoff.

## Downstream ownership

P0-6 consumes immutable official publications and NCP outcomes; derives standings, stats, usage, historical eligibility and division roster membership, with versioned rules and corrections/recalculation support. It must provide authoritative match-effective permission production rather than duplicate the verifier's reviewed input contract. A published result is not yet a complete standings/usage update.

P0-8 adds authorized, audited superseding results and targeted recalculation; do not edit original publication. P0-9 adds room provisioning/provider sync, assignment history, access limits and recovery; room observations alone are not authoritative admission proof. P0-7 reuses evidence/identity services for scrims but owns separate rating/salary and scrim rules. P0-10 owns integrated sandbox/live acceptance and commissioning, not duplicate feature development. P1-1 player grades and salary value depend on accepted performance metrics, not the legacy bestTime shortcut.

## Remaining review and operational constraints

Staff case actions currently require league administrator authority; department-specific actions/reassignment, comprehensive audit UI, and direct comparison against frozen published payload remain outstanding. Reminder policy currently covers the previous 24 hours via the scheduling channel without pings; delivery is at-least-once. Completion remains staff-established; trusted automated completion producer is unimplemented. The recorder capture and scoring acceptance, roster/usage rules, provider integration and enabled automatic end-to-end test are explicit activation blockers. No current format is approved. Manual legacy compatibility is not proof of unattended correctness.
