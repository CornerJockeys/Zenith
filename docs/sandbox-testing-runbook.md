# Zenith sandbox testing runbook

## Status — 2026-11-25
P0-1 and P0-2 implementation closeout; live acceptance pending. All five CI workflows passed at 20880047ac5c1d9206804b1ae449af87fa1c9df1. Cloudflare commissioning reported successful by operator at 76592d62be6bb211fb08fe97199ac0f06878608b, deployment version 8345ccd6-ba1e-4a21-b37f-69a11d1c3469. No production deployment or merge. New routes after that deployed checkpoint need sandbox redeployment.

## Deployment
Checkout feature/p0-1-r2-recording-intake, confirm expected HEAD and green CI. Build Activity (npm install --prefix activity; npm run --prefix activity build, from repository root). From backend/api:
- npx wrangler@4.125.0 d1 migrations list zenith-test --env testing --remote
- npx wrangler@4.125.0 deploy --env testing --dry-run
- Verify only TEST_CONTROL_DB (zenith-test, 851fff56-d485-4f91-ac98-0966f51dd430) and TEST_RECORDINGS_BUCKET (zenith-test-recordings), testing flag true, no cron or production routes.
- npx wrangler@4.125.0 deploy --env testing
- Verify secrets list contains TEST_RECORDER_SIGNING_SECRET and TEST_RECORDER_OPERATOR_TOKEN only. Never expose secret values.
- Verify GET https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health returns HTTP 200, testing, commissioned:true. Confirm preview URLs disabled. Health is configuration-only.
P0-3 adds migrations 0021–0028 (calendar, action tokens, vote authority, postponements, scheduling notification outbox, fixture backups, fixture drafts and fixture administration/check-in recovery). When deploying the P0-3 checkpoint, review pending migrations and apply only to zenith-test: npx wrangler@4.125.0 d1 migrations apply zenith-test --env testing --remote. Verify no migrations remain. Never apply to production. Never deploy without --env testing.

## Operator commands
Use a secure shell with TEST_OPERATOR_TOKEN set locally (not in source, terminal transcript or chat). Disable shell tracing. Never share the token. Base URL fixed to the testing Worker:
```sh
BASE=https://zenith-api-test.zenithtrackmania.workers.dev
curl --fail-with-body -sS -X POST "$BASE/v1/sandbox/fixtures/seed" \
 -H "Authorization: Bearer $TEST_OPERATOR_TOKEN" -H "X-Zenith-Confirm: true"
```
Expected: seeded or already_seeded; season sandbox-weekend; sandbox-match-1 and sandbox-scrim-1. Four synthetic identities TM900001–TM900004; take Discord IDs and franchise keys from response. These identities are for transport tests, not actual Trackmania account mapping.
Use same headers for POST /v1/sandbox/fixtures/new-run (fresh match/scrim IDs) and POST /v1/sandbox/recovery/run (bounded existing pipeline, honors recovery due times). No destructive resets.
Approve a code displayed by the development plugin:
```sh
curl --fail-with-body -sS -X POST "$BASE/v1/sandbox/players/$TEST_DISCORD_ID/recorder/approve" \
 -H "Authorization: Bearer $TEST_OPERATOR_TOKEN" -H "X-Zenith-Pairing-Code: $PAIRING_CODE"
```
Code must be 16 uppercase hexadecimal characters without hyphens. Use seeded Discord ID for TEST_DISCORD_ID. GET /v1/sandbox/players/{discordId}/recorder/devices with operator bearer lists device IDs; POST /v1/sandbox/players/{discordId}/recorder/revoke with operator bearer and X-Zenith-Device-Id revokes owned device.
GET /v1/sandbox/evidence/matches/{matchId} or /v1/sandbox/evidence/scrims/{scrimId} with operator bearer returns bounded receipt inspection, metadata checks only.

## P0-3 calendar smoke test
See [season-calendar-and-fixtures.md](season-calendar-and-fixtures.md) for a synthetic calendar payload and authorized preview/publication sequence. Run after fixture seed and test-only 0021–0025 migrations. Verify a stale preview fails, a repeat publication is idempotent, and original competitive week survives actual time changes. Calendar is locked after publication; retain fixtures and do not reset destructively.

## Weekend acceptance
- Compile Openplanet development plugin; confirm fixed testing origin and testing-specific credential file. No production build or credentials.
- Link synthetic player using operator approval, restart plugin, verify renewal, revoke remotely and verify subsequent authorization fails.
- Use a synthetic journal/fixture file for transport testing if live gameplay capture hooks are not implemented. Preserve exact bytes and record hash. Verify recovery after interrupted checkpoint write, explicit consent, declined evidence retained, restart retry, successful persisted acknowledgment.
- Upload both match and scrim evidence; confirm receipt IDs/hash/byte length and actual private R2 object in testing. Compare raw bytes independently, not only metadata. Retry same UUID/bytes and verify no duplicate object; same UUID changed bytes must conflict. Independent opposite team submissions remain distinct.
- Verify production routes denied, no production bindings/notifications/data changes, no test cron. Test wrong credentials and revoked device.
- Parser incompatibility is expected for experimental journal format; archive acknowledgment is not parser success or official publication. Capture hooks, real account identity binding, Discord Activity integration and parser improvements remain later work.
- Record results/errors and deployed SHA; do not share credentials. Do not delete evidence to reset tests.


### P0-3 batch 3 checks
Run the complete Match-Day Workflows suite before deployment. Exercise distinct administrator votes in the SQLite contract tests; the sandbox does not expose production Activity authentication. Confirm old schedule version cannot mutate after postponement, history retains the original competitive week and old time, and no automatic NCP results from overdue scheduling. POST /v1/sandbox/scheduling/maintenance with operator bearer and X-Zenith-Confirm:true runs proposal expiry only. Inspect outbox rows through authorized D1 tooling; sandbox never sends scheduling notices. Retry, stale suppression and overdue deduplication use injected delivery in regression tests, not live Discord.


### P0-3 batch 4 checks
Review and apply pending migrations through 0027 (0026 fixture backups, 0027 fixture drafts) only to zenith-test. With the sandbox operator, save two valid preview seeds under different labels using POST /v1/sandbox/seasons/sandbox-weekend/fixtures/backups, GET the list, POST backup-load and backup-compare. Verify retained fixtures and that an outdated revision cannot publish. Use POST /v1/sandbox/fixtures/drafts with {"expectedRevision":0,"fields":{"roomNumber":"Room 04"}}; confirm no new official match. Save another revision including draftId, expectedRevision and complete fixture fields. Validate using draft-preview, then explicitly draft-publish with draftId, expectedRevision, expectedCalendarRevision and confirm:true, using an unpublished division and nonduplicate fixture. Verify match ID equals draft ID, room number is not a provider assignment, and repeat publish is idempotent. Cancel an unrelated draft with draft-cancel; confirm no official match was cancelled. Do not publish a draft in a division already generated; that conflict is intentional. No production credentials or Discord delivery.


### P0-3 final acceptance
Apply pending migrations through 0028 to zenith-test only. With the operator bearer, POST /v1/sandbox/fixtures/import-preview with rows (1–100 normalized draft objects); POST /v1/sandbox/fixtures/import with the reviewed rows, contentHash, batchId and confirm:true. Repeat exact batch and verify no duplicate drafts. POST /v1/sandbox/fixtures/audit with seasonId and division; compare findings to expected quotas. POST fixture-list with seasonId. POST fixture-action with matchId, expectedRevision, expectedScheduleVersion, kind room or cancel, reason and confirm:true; room corrections also supply roomNumber. Verify original match identity, history, cancellation notification queued and guarded rejection when evidence exists. GET delivery and POST delivery-retry with explicit reason and confirm:true to inspect/requeue failed events (notice eventId or exhausted checkin matchId/scheduleVersion). Sandbox does not send Discord messages. Check-in retry and cancellation notification coverage use injected send functions in contract tests. No automatic penalties or deletion. Advanced calendar JSON remains supported; guided editing and availability collection deferred. Generated fixture replacement after cancellation needs a future audited workflow. 


### P0-4 development capture smoke test
After the test Worker is redeployed and isolated fixtures seeded, install the experimental zenith-recorder 0.0.2 package in Openplanet with MLHook and MLFeedRaceData dependencies. Check the Openplanet log for compiler errors before arming. Enable experimental capture, join the approved online School Campaign test room, open Capture, enter a session label and optionally expected server login, then Arm recording. Test a full round, warmup, respawn, finish, a map transition and mid-round stop or disconnect; compare visible game behavior with the journal's timestamps and raw observations. Explicitly stop and save before selecting Recordings and consenting to a sandbox upload. Confirm original evidence SHA/bytes and receipt. Raw unknowns must remain unknown, interrupted rounds must not become completed rounds, and missing feed entries must not be interpreted as DNF. This build has unverified Competition Tool-specific fields and speed units; no official result publication. No production credentials, rooms or deployment.


#### Highest-priority P0-4 finish test
Player A finishes a round and immediately leaves before player B finishes. Inspect the latest valid local checkpoint BEFORE map rollover: A's current-run finishTimeMs must already be saved in a finish_observation event. Then B finishes, and both original times must survive stop, local recovery and explicitly consented sandbox upload. Compare against visible times, including a run slower than an earlier best; repeat with identical finish times and verify separate players. Never treat bestTimeMs, incomplete waypoints or uncertain placement as verified finish. Capture at first observed terminal waypoint is not an authoritative server callback; rapid disconnect before feed visibility, multilap and scoring context need real game tests. See recorder REQUIREMENTS.md for the full acceptance checklist.


#### P0-4 room context and archive verification
Use experimental recorder 0.0.3 (not the older 0.0.2 package). After pairing, enter the synthetic match or scrim ID and select Type and Load backend room context before arming. Test missing assignment (unknown), expected login matching and differing login when an assignment is present; context is read-only, and expected-room setup is currently external to the plugin. Do not use a production room or credentials. Test loading transitions, reconnect and different-room finalization. After explicitly consented upload, inspect receipt listing then GET /v1/sandbox/evidence/{matches|scrims}/{sandbox-session-id}/receipts/{receiptId} with operator bearer. Expect integrity=bytes_verified and journal.sequenceValid=true for an intact journal, inspect finish times and count before/after early player departure. Compare against actual game times and local SHA-256. The sandbox response omits raw bytes and identities. Unknown speed and uncertain round association are not validated statistics. No extra migration introduced in this batch.


#### P0-4 speed and explicit finish acceptance
With two players in the approved online room, compare each player's explicit FinishTime and IsFinished with the displayed current-run result. Check that fallback then explicit confirmation does not duplicate an identical finish. Compare checkpoint speed estimates for local and remote cars against recorded game telemetry where possible; inspect signed sampleRaceTimeOffsetMs and provenance, confirm unavailable samples remain null and a respawn does not reuse pre-respawn speed. Test zero speed, stale/missing native player, race-clock reset, warmup and same-map restart. Verify native observedRoomName and scheduled expectedRoomName, reported finish order by login, respawn histories and raw podium/team context. Do not treat an unvalidated estimate or Teams MM flag as official.


### P0-4 closeout build and acceptance
Use the 0.0.4 sandbox source package from the Check Zenith Profile Packaging workflow artifact zenith-recorder-testing (or run python3 scripts/package-zenith-recorder.py in this checkout and verify the generated .op.sha256). It is pinned to the testing Worker. Install with MLHook and MLFeedRaceData and inspect the actual Openplanet compiler/log before running. Apply pending backend migrations through 0028 and deploy only the testing environment separately. Do not install a second copy of the same recorder concurrently.

Test matrix: pair/revoke a synthetic device; fetch scheduled room name and compare native server login/name; race in the approved test room; finish one player and immediately leave while the other races; record a slower run and equal-time finishes; verify explicit finish, remote speed estimates and unavailable speeds; warmup, respawn, elimination, spectator, console if available, same-map restart, map rollover, disconnect, reconnect and manual stop. Validate locally before upload. Reload after an interrupted capture and confirm latest consistent history, no duplicate sequence, and no auto-upload without consent. Test conflicting copies and missing consent-pinned bytes on disposable copies of test evidence only; confirm block and preserve originals. Exercise 4 MiB warning and 5 MiB limit on synthetic/nonproduction data, without discarding oversized recordings. Inspect operator receipt listings and bytes_verified diagnostics for both match and scrim uploads. Record compile/runtime errors and compare results against actual displayed game times. Packaging/CI is not proof of in-game correctness; remote spectators, Competition Tool contextual semantics, speed timing, full-session disk growth, and the upload limit require live validation. No production changes.

### Test execution register

Before isolated tests, read [IG gap, testing and remediation register](integration-gap-register.md) for scenario IDs, prerequisites, expected behavior and findings template. Derive migration order and package version from exact current branch; historical instructions above are prior checkpoints. Record every actual run under IG with sanitized evidence and link back to P0-10 acceptance. Do not treat an old sandbox deployment or green CI as proof of current live acceptance. A4 a0b2880 passed 8/8 CI; IG established, no live runs in this checkpoint. Next IB1 development.

### IB4 source-package acceptance handoff

Use the current 0.0.8 testing-only source package from exact green commit (not earlier 0.0.4 package), SHA-256 verified; actual Openplanet compile first. Follow IG-REC-01/08a/10b/11b and A contract tests. Test local controls on disposable copies, compare exported JSON bytes/hash, restart after protection/pause, simulate missing/conflicting pin and lost acknowledgment, re-upload exact UUID and compare receipt. No deletion implementation in this package; retention controls are preview. Do not manually delete original evidence to simulate cleanup. Verify isolated backend version and current migration inventory before separately authorized deployment. No tests executed here.

## IF preflight update — 2026-11-30
Use [commissioning-checklist.md](commissioning-checklist.md) as the current acceptance matrix. Older per-milestone migration instructions above are historical, not the current target. Final implementation schema is through 0104 (105 migration files including the initial migration); confirm actual pending test migrations and backup/restore before applying any. No production credentials, production migration or deployment. Verify current test deployment/health via authorized operator tooling rather than assuming the previous reported version is still deployed. Production Activity/Discord service routes remain intentionally inaccessible in testing mode; synthetic fixtures are not a substitute for an explicitly approved isolated Discord commissioning topology. The test Worker must not be switched to production mode to access them. No live checks were executed in this pass.

## IF1 current build and operator preflight
Source acceptance: all eight workflows green at 21c67a048c4ed079ea0737791c086168cc71d6bf. Use [IF1 operator preflight](commissioning-checklist.md#if1--source-acceptance-and-operator-handoff-2026-11-30-central) for exact read-only commands and stop conditions. Recorder 0.0.9 source artifact [zenith-recorder-testing](https://github.com/CornerJockeys/Zenith/actions/runs/46582184029) is available; verify .op.sha256, install once with dependencies MLHook and MLFeedRaceData, inspect Openplanet compiler/log before capture. Prior versions in this runbook are historical. No sandbox mutation or current remote verification has taken place; production deployment workflow must not be dispatched. Use test-only local authorized Wrangler session, review migration inventory through 0104, recovery point and dry-run before executing remote migrations/deployment. No secret values in chat.

### IF2 — sandbox deployment acceptance (operator evidence)

Operator terminal output confirms the accepted code SHA 21c67a0 was checked out in detached Codespaces worktree Zenith-IF; remote preflight listed exactly 0021–0104 pending, two testing secret names only, dry-run test-only bindings, and a pre-migration D1 Time Travel bookmark obtained (keep locally; not stored here). Operator applied all 84 pending migrations successfully to zenith-test, deployed explicitly with --env testing, and Wrangler reported version 2b62b355-2b9d-46ea-8048-68b933e87b99 at https://zenith-api-test.zenithtrackmania.workers.dev. Deployment bindings only TEST_CONTROL_DB/TEST_RECORDINGS_BUCKET and testing vars; preview URLs disabled. Post-deployment GET /v1/sandbox/health returned status ok, environment testing, commissioned true. Evidence supplied by operator, not independent live access; health is configuration-only. Explicit post-migration list showing no pending migrations was not supplied and should be obtained as a read-only confirmation. No restore executed or tested; no production change indicated. No source changes in this checkpoint. Next IF3 seed/reuse synthetic fixtures via sandbox operator credential, install exact green 0.0.9 source artifact, verify in-game compilation then pair, capture and byte-verify independent receipts. Do not share operator token or pairing code; no actual game/Discord acceptance yet. All six living docs updated.
