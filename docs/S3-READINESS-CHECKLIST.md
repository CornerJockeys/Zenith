# MLE Trackmania S3 Readiness Checklist

> **Purpose:** launch-critical operational checklist for Season 3. This is intentionally narrower than `S3-PLUGIN-TODO.md`, which remains the long-term feature/research backlog.
>
> **Rule:** if an item is not required to run, verify, recover, or support official S3 competition, it should not block launch.

## Status legend

- [x] Proven / operational enough for S3
- [ ] Required before S3 launch
- [~] Useful for S3 but may ship with a documented fallback
- [>] Tracked elsewhere / intentionally deferred

---

## 1. Platform / repository foundation

- [x] Reusable TM League foundation is no longer MLE-centric in generic runtime code.
- [x] League-specific configuration is namespaced under `config/leagues/MLE/`.
- [x] Module registry, named profiles, neutral canonical assets, league-scoped backend data, and profile packaging are in place.
- [x] CI validates generic internals, league config synchronization, backend data namespacing, backend tests, scrim bot tests, and profile packaging.
- [x] `mle-testing` and `mle-production` distributions can be produced from the module profile system.
- [ ] Define the exact S3 production deployment profile/version/tagging process.
- [ ] Define rollback procedure for plugin/backend/bot releases used during S3.

## 2. Canonical S3 league data

- [ ] Freeze the S3 team list, team shorthand/club tags, divisions, branding, and canonical team assets.
- [ ] Confirm current player snapshot contains the S3 roster and stable Trackmania account IDs.
- [ ] Confirm Discord IDs needed by bot workflows are present for active S3 participants/staff.
- [ ] Confirm map pool and map UIDs for every S3 division/map variant.
- [ ] Confirm map-record snapshot generation/update procedure for the S3 pool.
- [ ] Confirm S3 club IDs / club membership assumptions used by official operations.
- [ ] Add an explicit pre-season data validation run that fails on missing/duplicate player IDs, unresolved teams, invalid division mappings, or missing map UIDs.

## 3. Backend / API

- [x] Canonical `tm-league-api` code exists with league-scoped backend data selection.
- [x] Player identity is neutralized around `accountId`, `discordId`, `tmid`, and `leagueName`; MLE compatibility fields can remain at the MLE boundary.
- [x] Backend CI/tests and deploy workflow exist.
- [~] Repository JSON snapshots are acceptable temporary read storage before the permanent database exists.
- [ ] Confirm deployed production Worker matches `main`/the S3 release tag before launch.
- [ ] Verify all player/map/team/leaderboard endpoints against the final S3 snapshots.
- [ ] Decide the minimum operational write path required before S3 (submission/status/audit) versus what may remain repository-backed temporarily.
- [ ] Document backend outage fallback: what official matches can still proceed, what data must be retained locally, and how it is reconciled afterward.
- [>] Permanent database design/migration can remain a separate project unless a launch-critical workflow proves it is required.

## 4. Nadeo authentication and official-room foundation

- [x] Player-context Nadeo authentication has been proven for Club operations.
- [x] Seeded player refresh-token renewal works headlessly through GitHub Actions.
- [x] Refresh-token rotation/persistence has been proven across scheduled runs.
- [x] Safe lifecycle test proved create -> readback -> join readiness -> password retrieval -> edit -> deactivate on test Club 144574.
- [x] Official Club 51617 remains protected from test writes.
- [ ] Define the runtime secret/credential handoff for the actual hosted operations bot; GitHub Actions secrets alone are not the bot runtime secret store.
- [ ] Confirm production automation player account, Club role, credential ownership, and staff-change rotation procedure.
- [ ] Add an operator-visible auth-health check before official match provisioning.
- [~] Fresh fully-headless player-login/bootstrap remains unresolved; the seeded renewal chain is sufficient if documented and monitored.

## 5. Official league match rooms

- [x] MLE match-room naming contract is defined and validated (`TEAM vs TEAM ROUND DIV`).
- [x] Match-room planning is deterministic and review-gated.
- [x] Shared room-provisioning provider can perform the underlying Nadeo room lifecycle.
- [ ] Bridge a reviewed league-match plan to the shared room provisioner.
- [ ] Persist/audit the initiating Discord staff member, match ID, room/activity IDs, maps, settings, provider identity, and timestamps.
- [ ] Implement `/rooms plan`, `/rooms review`, and `/rooms provision` as a complete staff workflow.
- [ ] Implement room completion/deactivation and reconciliation for rooms created successfully when a later API step fails.
- [ ] Define the exact S3 competition-room recipe: script/mode, map list, region, player cap, warmup, scoring, password/whitelist behavior, spectator policy, and fallback procedure.
- [ ] Test an end-to-end S3-style league room using only the personal test Club before enabling writes to the official Club.
- [ ] Perform one controlled official-Club dry run only after the test-club path is accepted and explicit production authorization is given.

## 6. Native competition controls / match integrity

- [ ] Prove Nadeo Competition participant/match whitelist automation for official competition rooms.
- [ ] Prove Ready Manager behavior with the intended S3 team size and substitutions.
- [ ] Verify that a roster larger than the active lineup can join while the required number of non-spectating players can satisfy readiness.
- [ ] Verify how incorrect red/blue/team assignment affects ready/start behavior.
- [ ] Determine whether direct player side assignment is available/reliable enough for operations.
- [ ] Identify the Nadeo Competition / Live Match result payload that can be retained as independent verifier evidence.
- [>] Scrim-specific rotating team-generation experiments remain on `SCRIM-SYSTEM-V1-CHECKLIST.md` and do not block league-match readiness unless reused by the league workflow.

## 7. Recorder / official match capture

- [x] Recorder schema v1 and event-driven round lifecycle are documented.
- [x] Recorder retains stable account identity, team number, checkpoints, respawns, finish/DNF state, and optional telemetry.
- [x] Finalized rounds are deduplicated by deterministic `roundKey` and unusual/incomplete rounds are retained instead of silently discarded.
- [ ] Connect recorder capture to explicit official-match context so arbitrary lobby activity cannot become an official submission.
- [ ] Finalize official map/round boundaries: exclude lobby/warmup noise and capture only the actual match.
- [ ] Remove/parameterize assumptions such as the current default expected player count of six where S3 format requires something else.
- [ ] Add interrupted-recorder recovery/rehydration or establish a tested manual recovery procedure.
- [ ] Implement durable submission/retry behavior so a backend/network failure cannot lose a valid match.
- [ ] Preserve local recorder artifacts until the submission is acknowledged and verified.
- [ ] Provide clear armed / recording / complete / failed / awaiting-submission state to the operator/player without requiring log inspection.
- [ ] Preserve manual replay/data upload fallback.

## 8. Submission, parser, verifier, and canonical match result

- [ ] Define/version the recorder-to-backend submission contract.
- [ ] Define the canonical verified match-result schema consumed by Elo, standings/stat workflows, and report cards.
- [ ] Implement submission intake with idempotency so retries cannot create duplicate matches/rounds.
- [ ] Implement parser normalization from recorder/replay input to the canonical result without destroying raw evidence.
- [ ] Implement verifier checks against expected match metadata: teams, players, maps, round count, scores, match identity, and obvious malformed/incomplete capture.
- [ ] Add Nadeo Live Match / Competition result comparison as an independent verifier signal where available.
- [ ] Preserve raw recorder/replay evidence alongside parsed/verified output for later audit or manual reparse.
- [ ] Define verifier outcomes at minimum: verified, needs-review, rejected/invalid, and reprocessed.
- [ ] Build staff-facing status/reparse/review actions through the ops bot or equivalent admin surface.
- [ ] Test normal finish, DNF, disconnect, substitution/team change, partial capture, duplicate submission, and backend retry fixtures.

## 9. Manual fallback and recovery

- [ ] Staff can manually submit a replay/data file when automatic submission fails.
- [ ] Manual submissions enter the same parser/verifier pipeline rather than a separate untracked process.
- [ ] Staff can identify the intended match for a manual submission without relying only on filenames.
- [ ] Staff can re-run parsing/verification after a bug fix without altering the retained raw source.
- [ ] Define what happens when recorder data and Nadeo/replay evidence disagree.
- [ ] Write a short match-day recovery runbook covering recorder failure, backend failure, room provisioning failure, wrong teams, and missing player identity.

## 10. Elo / downstream statistics

- [ ] Confirm the S3 Elo implementation and inputs are the intended production rules, not legacy/reference behavior.
- [ ] Elo updates consume only canonical verified match results.
- [ ] Casual/non-rated activity cannot enter production Elo.
- [ ] A corrected/reprocessed match can be reconciled without double-applying Elo.
- [ ] Keep an auditable before/after rating record per applied match.
- [ ] Test substitutions, incomplete matches, and corrected results against Elo application rules.
- [>] Scrim Elo/polish remains deferred with the rest of the scrim V1 beta work unless S3 policy explicitly requires it.

## 11. PROD / broadcast readiness

- [>] PROD overlay/operator work is owned by the dedicated PROD development chat.
- [ ] Before S3 launch, record a simple go/no-go from that workstream for the required S3 broadcast feature set.
- [ ] Confirm the production build consumes final S3 league config/assets rather than hand-edited duplicate data.
- [ ] Confirm advanced-stat authorization/whitelist behavior for the intended production users.
- [ ] Run at least one full broadcast rehearsal using S3-style room/match data.

## 12. Report cards

- [>] Report-card generation is owned by the dedicated report-card workstream.
- [ ] Before S3 launch, decide whether report cards are launch-critical, week-one-critical, or allowed to arrive later.
- [ ] If required at launch, report cards consume the same canonical verified result rather than a separate bespoke match parser.
- [ ] Confirm handling for fewer-than-normal games/maps and zero-score players before relying on automatic generation.

## 13. Scrim system

- [x] Core queue/check-in/map-plan foundation exists and has automated tests.
- [x] Nadeo room lifecycle foundation needed for later scrim automation is proven.
- [>] Remaining V1 scrim polish/research is intentionally deferred to `docs/SCRIM-SYSTEM-V1-CHECKLIST.md` until beta testers are available.
- [ ] Before S3 launch, decide only the minimum scrim requirement actually needed by league policy and ensure that subset works; do not make the full V1 polish list a launch blocker.

## 14. Player-facing OPS plugin / eligibility

- [ ] Freeze the S3 player-facing feature set; do not let the long-term plugin backlog become launch scope.
- [ ] Confirm leaderboard/map data loads against the final S3 API/map pool.
- [ ] Confirm mixed PC/console league operations do not assume all competitors run Openplanet.
- [ ] Define the minimum player eligibility/self-check needed for S3: account linkage, roster/team/division, club membership if required, plugin version, and recorder readiness where applicable.
- [ ] Provide actionable failure reasons rather than only a binary ready/not-ready signal.
- [~] Quick-join/plugin room popup can ship later if Discord/bot distribution of room access is a reliable S3 fallback.

## 15. Deployment, observability, and operational ownership

- [ ] Identify production owner for backend deploys, bot deploys, plugin releases, Nadeo credentials, and emergency rollback.
- [ ] Separate testing/staging identities and credentials from production identities.
- [ ] Verify no test Club IDs, test tokens, test API URLs, or development-only flags are active in the S3 production profile.
- [ ] Define minimum logs/audit records needed to answer: who provisioned the room, who submitted the match, what was verified, what was changed/reprocessed, and which version handled it.
- [ ] Create one staff-facing S3 match-day runbook with the normal flow and fallbacks.
- [ ] Create one pre-match health checklist that can be completed quickly before an official block begins.

---

# S3 go/no-go gates

S3 technical operations are **GO** when all five gates below are satisfied:

1. **Identity/data gate** — final roster/map/team data is validated and the production API resolves it correctly.
2. **Official match gate** — staff can provision or reliably create the correct official room, get the intended players into it, and recover manually if automation fails.
3. **Capture gate** — a complete match can be recorded and its raw evidence retained even through a transient upload/backend failure.
4. **Verification gate** — submitted evidence can become one canonical verified result, with staff review/reparse and manual-upload fallback.
5. **Operations gate** — deployed versions, credentials, ownership, logs, and rollback/recovery procedures are known before match day.

PROD polish, report-card polish, Community/Events features, advanced scrim automation, coaching/practice systems, and permanent-database work do **not** block S3 unless league policy explicitly makes them part of the required match-day workflow.

## Recommended active build order from this checklist

1. Final S3 data validation / production API sanity.
2. Official league-match room provisioning integration and competition controls.
3. Recorder official-match context + durable submission/retry.
4. Canonical match-result contract + parser/verifier/manual upload.
5. Elo/downstream application of verified results.
6. Match-day runbook, health checks, deployment/rollback rehearsal.

Keep PROD and report-card implementation in their dedicated workstreams; this checklist only tracks their launch dependencies.
