# IG — Living gap, testing and remediation register

Created 2026-11-29 at A4 code checkpoint a0b2880 (8/8 CI observed). User requested a persistent log of missing features and items deliberately left for testing, so future testing has a direction. IG is maintained NOW, alongside IB–IF, not postponed until the end. IF/P0-10 owns the isolated environment and integrated acceptance execution; IG owns individual uncertainties, dependencies, defects, tests, evidence and closure. Existing P0/P1 obligations and approved rules are not replaced or renumbered. This is a documentation register, not runtime diagnostic logging or automatic test execution.

## How to use this register

- Each ID is permanent. Add new IDs for discoveries; split complex scenarios into subcases (e.g. IG-REC-03a), do not reuse or silently remove IDs. Mark superseded with successor link.
- At every development turn update this register for changed items, newly discovered omissions, deferred work, CI/live test findings and next tests. If nothing changes, record the checked register/no change in the master handoff. Link affected source docs and exact commit/test evidence. Never declare a live pass from a package build or synthetic CI.
- Types: TEST = behavior to validate; BUILD = missing implementation; POLICY = explicit league decision; DATA = population/scale dependency; OPS = external setup or authorized operation. State: OPEN (unresolved), WAIT (named prerequisite), READY (prerequisites verified for specific test environment), RUNNING, PASS, FAIL, DEFERRED, SUPERSEDED. Track actual execution separately from implementation and CI. Initial entries below are OPEN/WAIT/DEFERRED; none have recorded live passes here.
- Suggested priority: P0 = safety, identity, integrity or release gate; P1 = required workflow/functional acceptance; P2 = scale/usability or explicitly deferred enhancement. Priority is triage, not permission to enable policies or change approved scope. Source document obligations prevail over this index.
- Test only against intentionally commissioned isolated fixtures; note expected outcome before testing. If behavior/rules unknown, use exploratory test, record actual observations, and request policy decision if necessary. Never define a passing outcome by assuming a native API or inherited MLE rule.
- For failure, preserve original evidence, classify severity/scope, reproduce on test fixture, add regression where practical, fix on branch, record CI and retest live as appropriate. Close only with linked evidence and confirmed expected outcome or explicitly approved deferment. Unresolved P0 gates block applicable feature activation; IF/P0-10 remains the release gate.

## Initial triage and test order

1. IG-ENV: verify exact build, migration sequence, isolated resources, disabled automation and restore plan before any test writes.
2. IG-A and IG-REC: linked device and basic recorder compile/capture/archive, then adversarial recording scenarios and client transitions; run with real four-racer 2v2 where appropriate.
3. IG-MATCH and IG-ROOM: scheduling, team actions, provider capabilities/access, provisioning, teardown and independent verification; do not attempt external writes before authorization and confirmed configuration.
4. IG-SCRIM, IG-ECON, IG-COR: queue through accepted evidence and guarded economy/corrections; source and policy gates must be satisfied before any positive official-credit tests.
5. IG-CLIENT, IG-DATA: Discord/Activity parity, projections, notifications, security and scale; cross-client retests and IF acceptance matrix.
   
These are dependency groups, not a requirement to wait for every item in a group before running safe independent tests. Record test cases and observed results as each integration is implemented. Baseline synthetic CI is green; no currently commissioned test deployment is asserted.

## Register — isolation, storage and shared contracts

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-ENV-01 | P0-2/10 OPS P0 | WAIT approved isolated deployment | Inventory exact deployed SHA, D1 migrations (derive from current branch, not old runbook cutoff), R2, PG, Discord test guild, Nadeo test club, secrets separation | Record nonsecret resource IDs/schema/build; production bindings, cron and notifications untouched |
| IG-ENV-02 | P0-2/10 OPS P0 | WAIT authorized test resources | Restore/recovery, rollback/disable switches, compatibility across deployments | Verified restore on disposable fixtures; no history loss or accidental activation |
| IG-ENV-03 | P0-1/5 TEST P0 | WAIT actual D1/R2 | Concurrent archive, pointer write interruption, corrupt/missing objects, leases and retry after lost ack | Exact raw bytes/hash/length, unique transport retry, distinct independent receipts, no false verification |
| IG-A-01 | IA1 TEST P1 | WAIT IB1 CI + isolated Openplanet/runtime | Discover matching roster/leadership and scrim participant sessions; 10-row paging, 24h/7d windows, expiry/assignment change, cross-player/league/season | Relevant list only; invalid/stale cursor handled, manual fallback preserved; live paging is not frozen snapshot |
| IG-A-02 | IA1/4 TEST P0 | WAIT IB1 CI + isolated Openplanet/runtime | Select current/old session, unknown/mismatched/stale room, equal names and ambiguous identities; refresh after reschedule or plan change | Exact scope shown; no automatic binding/admission; preserve manual capture |
| IG-A-03 | IA2 TEST P0 | WAIT IB2 CI + isolated Openplanet | Single/both/no franchise affiliations, explicit @uncredited, revoked temporary staff, cancelled fixture and immutable retry | Explicit choice; receipt credit revalidated; no opposing-side substitution or false quorum |
| IG-A-04 | IA3 TEST P0 | WAIT IB3 CI + isolated Openplanet | Owner receipt states, pending/parsed/review/failed, opposing evidence, stale revisions, correction/withdrawal, legacy scrim row | Owner-only sanitized status; archive metadata not fresh hash verification; no result or credit inferred |
| IG-A-05 | IA4 TEST P0 | WAIT test deployment | 401 renewal/revocation, 403, 404, 405, 409, 413, 415, 503; wrong environment and query, revocation during body upload | Same dispatcher contract; no unauthorized writes/cache/secret leakage; preserved local evidence and bounded retries |
| IG-A-06 | IA4 TEST P0 | WAIT real storage concurrency | Auth change at write boundary, simultaneous reschedule, retry and archive | Document observed race behavior; no claim of atomic auth across D1/R2; block unsafe promotion |

## Register — recorder (IB/P0-4)

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-REC-01 | P0-4 TEST P0 | WAIT IB package + Openplanet | Actual AngelScript compilation; MLHook/MLFeedRaceData dependency/runtime and single install | Capture compiler/runtime logs, package hash and versions; fix actual errors |
| IG-REC-02 | P0-4 TEST P0 | WAIT real online room | Four racers, exact stable account/team attribution, PC/console and spectator participation | No name-based identity invention; unknowns retained; no PC-only evidence gate |
| IG-REC-03 | P0-4/5 TEST P0 | WAIT real races | Full-field warmup, same-map restart, repeat map, loading gap, map rollover, manual stop | Raw history retained; official scoring classification uses contextual facts; partial/interrupted not silently scored |
| IG-REC-04 | P0-4/5 TEST P0 | WAIT real races | Early exit immediately after finish; slower-than-best current run; equal-time finishes; fallback then explicit finish; DNF/elimination | Preserve actual time, position and finish evidence without duplication or bestTime substitution; compare actual displayed results |
| IG-REC-05 | P0-4 TEST P1 | WAIT real races | Local/remote checkpoint speed, zero speed, stale/unavailable samples, respawn, clock reset and latency | Record sample offsets/age/provenance; unknown stays null; estimates not server authority |
| IG-REC-06 | P0-4/9 TEST P0 | WAIT native room | Native server login/name, reconnect, different-room transition, expected versus observed identity | Retain observed identity; compare exact login where supported; never infer provider IDs/admission from names |
| IG-REC-07 | P0-4 TEST P1 | WAIT real spectators | Continuous joins/leaves, unspawned racers and remote spectators | Distinguish unknown observation from confirmed spectator; record actual visibility limits |
| IG-REC-08 | P0-1/4 TEST P0 | WAIT IB4 CI + isolated Openplanet | Reload/crash recovery, interrupted checkpoints, duplicate sequence, missing/conflicting pinned bytes | Last consistent history recovered; no automatic upload, silent overwrite or discarded originals |
| IG-REC-09 | P0-1/4 DATA P1 | WAIT full-length recordings | Disk growth and cumulative snapshots; 4 MiB warning and 5 MiB ceiling | Measure representative full sessions; preserve oversized local file; choose bounded delivery only if needed |
| IG-REC-10 | IB1–4 BUILD P1 | OPEN IB1–3 CI validated; IB4 source committed; cleanup executor open | Discovery/selection, scope/readiness UX, attribution/consent, owner status, protected export/retention/reupload and recovery | Implement staged IB, attach CI and package checks; live acceptance tracked separately above |
| IG-REC-11 | P0-1/4 TEST P0 | WAIT IB4 CI + live | Pair/redeem/renew/revoke, lost acknowledgment, different account, manual upload fallback | Device binding remains exact; UUID/bytes/claim pinned, consent explicit, no duplicate retry or unintentional upload |

## Register — matches, scheduling, verification and restrictions

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-MATCH-01 | P0-3 TEST P1 | WAIT test calendar | Draft/generate impossible and valid fixtures, reroll/backups/restore/publish, actual vs original week, postpone and reschedule | Preserve fixture identity, authoritative revisions, time and calendar lineage |
| IG-MATCH-02 | P0-3/5 TEST P0 | WAIT IC/IE | Both-team scheduling/played votes, stale acceptance, missed check-in/catch-up, NCP votes and missed responses | Only current authorized votes count; no impersonation; bounded retry and exact audit |
| IG-MATCH-03 | P0-5 TEST P0 | WAIT approved format + real evidence | Independent opposing submissions, same actor both teams, identical hashes, late/uncredited/conflicting receipts, stale scope | Preserve every original; require distinct opposite-team authority; conflicting scoring blocks/reviews appropriately |
| IG-MATCH-04 | P0-5 TEST P0 | WAIT accepted parser/source | Verify ordered maps/rounds, roster/side, actual scoring, podium and room mismatch; observation-only journals | Unknown/unsupported evidence cannot promote; no invented result or scoring policy |
| IG-MATCH-05 | P0-5 TEST P0 | WAIT isolated publication | Concurrent publish, stale input, normal vs permitted Admin Push, new conflicting evidence after publication | Atomic guarded publication; actual verdict retained, originals unchanged; canonical status updates |
| IG-MATCH-06 | P0-5 BUILD P1 | OPEN | Trusted automated completion producer; department-specific case actions/reassignment, full audit and frozen result comparison UI | Implement reviewed authority and bounded audit; no automatic completion guessed |
| IG-MATCH-07 | P0-5 POLICY P0 | WAIT league decision + approved parser | Actual scoring/roster/usage and submission-window/wait-after-escalation policy; automatic publication activation | Explicit versioned rules, negative and positive isolated tests, keep switches off pending signoff |
| IG-MATCH-08 | P0-S TEST P0 | WAIT configured roster/policy | Managed rotating lineup, match-effective permissions, suspension after lock, stale roster, covered slot and substitution | Personal restrictions remain independent; invalidate stale lineup; no automatic usage from planned lineup |
| IG-MATCH-09 | P0-S POLICY/BUILD P0 | WAIT league decisions | Permanent signing, cross-division salary/slot treatment, reinstatement, already-served match-count sanctions and actual-time clearance | Adopt versioned rules before implementing unsupported paths; no automatic retroactive sanctions |
| IG-MATCH-10 | P0-S TEST P1 | WAIT isolated lifecycle | Match-bound completion, postponement, natural expiry, reinstatement and notices | Exact scope and idempotent transitions, disabled automation respected |
| IG-MATCH-11 | P0-3/9 POLICY/BUILD P1 | WAIT attendance evidence + league decision | Spectator cap, exemptions, registration, release quorum, sanctions and team responsibility | No arbitrary blame or caps; restricted attendance provenance and actual visibility before policy adoption |

## Register — native provider and rooms

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-ROOM-01 | P0-9b OPS/TEST P0 | WAIT approved provider/PG fixture | Known-ID recovery, interrupted create before/after checkpoint, worker quiescence, unknown ID | Exclusive execution lock, authenticated scoped recovery, no blind name matching or duplicate room |
| IG-ROOM-02 | P0-9b TEST P0 | WAIT actual room | Lost teardown/close responses, confirm inactive readback, PG-to-D1 ordering and retry | No premature close/receipt fence; revoke join access and retain historical identity |
| IG-ROOM-03 | P0-9c POLICY/BUILD P0 | WAIT actual provider capabilities | Versioned access policy, exact match binding, lineup/spectator authorization and native whitelist/Ready Manager | Verify real capabilities/readback; no grant from draft or generic Club evidence |
| IG-ROOM-04 | P0-9c TEST P0 | WAIT provider + approved policy | PC/console join, correct teams/sides, unauthorized spectators/substitutes, rotating maps, reconnect and roster change | Native enforcement and safe start gate demonstrated; no all-map grant from roster alone |
| IG-ROOM-05 | P0-9d POLICY/TEST P0 | WAIT map pool and rules | Adopt pick/ban format, turn, deadline, timeout and authorized positions; team opt-in vs dry run, wrong turn, stale fixture, final lock | No provisioning fallback from incomplete picks; ordered immutable lock matches room and verifier |
| IG-ROOM-06 | P0-9e BUILD/TEST P0 | WAIT provider/native enforcement | Secure scoped credential delivery, revocation, staff/player access and expired links | No secrets in outbox, logs, general recorder context or unauthorized clients; no grant until commissioned |
| IG-ROOM-07 | P0-9e OPS P0 | WAIT authorized DB inspection | Execute prepared historical outbox count-only SQL, review flagged shapes/values, exposure response | Document counts privately, no raw secret payload; rotate/revoke/remediate as authorized; CI is not historical audit |
| IG-ROOM-08 | P0-9f BUILD/TEST P0 | WAIT authenticated native read adapter | Retrieve and archive independent provider evidence; verify room/session/map/round/player identities, finish milliseconds, placement and scoring | Exact comparison; missing facts review, differences block, no bestTime/order inference; authenticate actual source before credit |

## Register — scrims, economy, corrections and data

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-SCRIM-01 | P0-7/ID TEST P0 | WAIT ID + isolated queue | Join/check-in/timeouts/retry, restriction while queued, duplicate sessions, frozen season/plan, cancelled/closed recovery | Canonical identities checked at all admission stages; no stale activation/duplicate rooms |
| IG-SCRIM-02 | P0-7/9 POLICY/BUILD P0 | WAIT provider + approved scoring | Competitive/casual/development rules, map minimum, rotating lineup, DNF/tie/participation and authoritative result source | Explicit frozen policy and authenticated evidence; development never competitive credit |
| IG-SCRIM-03 | P0-7 TEST P0 | WAIT closed test sessions | Independent receipts, observations only, raw/derived integrity, late/conflicting evidence, stale review, participant mismatch | No accepted result or credit from uncommissioned source; preserve all evidence |
| IG-ECON-01 | P0-7 POLICY/TEST P0 | WAIT adopted Elo/source | Initialize states, exact rank and all-player atomic application, earlier pending overlapping sessions, duplicate/late retry | Pure/synthetic guards retained; no partial or duplicate Elo; positive live path only with approved source |
| IG-ECON-02 | P0-7 POLICY/TEST P0 | WAIT salary/cap rules and data | Independent salary values, Eastern weekly cutoff/DST, fixture vs scheduled week, late/missing snapshot, both caps/substitute/displaced treatment | No guessed clearance, automatic penalty or derived salary authority; historical snapshots pinned |
| IG-ECON-03 | P0-7 POLICY/TEST P0 | WAIT eligibility policy and source | Point award, qualifying queues/lifetime/threshold, inheritance/spending/carryover, late credit, expiration and DST, hourly cache and restrictions | Candidate preview distinct from reviewed official eligibility; personal restrictions cannot be cleared by points |
| IG-ECON-04 | P0-7 BUILD P2 | DEFERRED classified roster/data | Free-agent self-only eligibility, pre-draft and weekly compliance presentation; partial credit if adopted | Do not imply official projection absent roster; retain policy dependency |
| IG-COR-01 | P0-8 TEST P0 | WAIT isolated official results | Hold/reaffirm/replace/adjudicate match result, covered slot usage, retained original and all downstream consumers | Immutable successor and canonical current result; stale review blocked; original evidence retained |
| IG-COR-02 | P0-8 BUILD P0 | WAIT trusted accepted source | Authoritative accepted scrim successor and cross-session corrected Elo/points replay; atomic promotion | Complete source coverage, preserved ledgers, no partial or invented credit |
| IG-COR-03 | P0-8 POLICY/BUILD P0 | WAIT explicit historical rules | NCP-to-played/replay/reschedule and played-to-NCP, retroactive eligibility/cap/salary/slot lineage and already-served sanctions | Bilateral withdrawal stays unresolved until authorized disposition; no silent sanction reversal |
| IG-COR-04 | P0-8 DATA P1 | DEFERRED populated data | Measure 8-receipt/500-session/1000-seed/200-policy/size limits; decide paging/materialization and resumable replay | Fail closed above bounds; no silent partial finalization; user approved waiting for real data |
| IG-DATA-01 | P0-6/8 TEST P0 | WAIT accepted events | Standings/statistics/usage/playoff projections, correction rebuild, generation/hour invalidation and historical source scope | Canonical current events only; stale/incomplete data unknown; verify all downstream clients |
| IG-DATA-02 | P0-6/7 DATA P1 | WAIT populated data | Eligibility cache bounds, projection paging, operational performance/coverage, data growth | Measure actual load; report unknown/incomplete states and prioritize real bottlenecks |

## Register — Discord, Activity and operational workflows

| ID | Source / type / priority | State / prerequisite | Scenario, question or missing deliverable | Expected outcome / evidence |
|---|---|---|---|---|
| IG-CLIENT-01 | IC BUILD/TEST P1 | OPEN IC1 validated; IC2 source committed; ownership blocker | Worker/OPS/scrim command ownership, match discovery/status, pick-ban, room status and NCP withdrawal | Shared backend rules, no competing registrations, authorized interactions |
| IG-CLIENT-02 | IC/IF TEST P0 | WAIT isolated Discord | Missing-recording reminders, result notices, check-in, stale/retry/duplicate delivery, correct team/channel and staff inbox | No production ping; distinguish waiting vs failure; deduplicate normal notices and report ambiguous delivery |
| IG-CLIENT-03 | ID BUILD/TEST P1 | OPEN ID | Scrim player queue/check-in/room/recording status, history and guarded eligibility/salary view | Lifecycle parity and explicit no-credit status |
| IG-CLIENT-04 | IE BUILD/TEST P1 | OPEN IE | Activity match/scrim parity, standings/statistics, player/team dashboard, guided admin inputs and correction history | Real browser/mobile acceptance; no JSON-only blocker for ordinary workflow |
| IG-CLIENT-05 | P0-S/7/9 TEST P0 | WAIT IC/IE/browser | Player/team/staff/admin scope, revoked roles, actor spoofing, cross-team data and per-map room access | Private identity, moderation reason, credentials and rating data never leak; no client-side authority |
| IG-CLIENT-06 | P0-7/P1-3/4 BUILD P2 | DEFERRED P1 | Report/card outputs with fewer maps, zero points, modular map set, trigger choices, PROD/COM canonical results | Retain as existing P1 dependencies; do not require advanced outputs for P0 unless explicitly adopted |

## Source index

- [Master roadmap](RESTRUCTURE.md), [integration roadmap](client-integration-roadmap.md), [P0-10 acceptance matrix](p0-10-acceptance-gates.md), [sandbox runbook](sandbox-testing-runbook.md).
- [P0-1 storage](recording-storage-architecture.md), [P0-3 scheduling](scheduling-and-testing-modules.md), [calendar/fixtures](season-calendar-and-fixtures.md), [P0-4 recorder requirements](../zenith-recorder/REQUIREMENTS.md), [P0-5 acceptance handoff](p0-5-acceptance-handoff.md).
- [P0-S](p0-s-suspensions-and-substitutes.md), [P0-6 engine](p0-6-league-data-engine.md), [P0-7 economy](p0-7-scrim-economy.md), [scrim checklist](SCRIM-SYSTEM-V1-CHECKLIST.md), [P0-8 corrections](p0-8-corrections.md), [P0-9 rooms](p0-9-room-management.md), [client protocol](plugin-protocol.md).

Initial inventory is a consolidated first pass, not an exhaustive source-to-test proof. Review the linked requirements during each affected batch; older statuses are superseded by later validated implementation checkpoints, not erased. Add newly recovered obligations and break compound scenarios into smaller reproducible tests.

## Execution and findings log (append-only observations)

No actual isolated/live execution recorded at creation. Latest known code baseline: a0b2880, all eight CI workflows passed; no new deployment or migration authorized. Next development IB1; first operational test remains IG-ENV-01 when authorized.

Use one entry per run/observation (copy this template; do not include tokens, passwords, personal identifiers or raw private evidence):

- ID / subcase; date UTC/ET; tester role; state; priority; related milestone.
- Commit/package SHA; schema/fixture/policy revisions; isolated environment; versions; prerequisites.
- Steps and input scope; expected behavior; actual behavior (or exploratory finding); reproducibility.
- Evidence: restricted artifact reference/hash and sanitized logs/screenshots; CI job or test file; no raw credentials.
- Impact/severity; suspected cause vs confirmed cause; proposed fix or explicit policy question; owner (assign when known); next action; dependency.
- Fix commit/PR, regression, CI and live retest result; closure decision or approved deferment with trigger. Do not overwrite previous failed runs.

### Register history
- 2026-11-29: user approved IG; initial inventory populated from existing P0 and integration documentation. IA fully CI validated at a0b2880. No tests executed in this documentation turn. IB1 is still the next implementation task.

- 2026-11-29 IB1 source checkpoint (CI pending): prior 5d010b2 8/8. IG-A-01/02, IG-REC-01/06/10: explicit refresh, page selection, owner/scope freshness and advisory room comparison implemented; no live test run. Add IG-REC-10a follow-up: readable scheduled-time display (UTC epoch placeholder), investigate in-game UI layout and whether automatic one-time refresh is desirable after real usage; P2 OPEN, no change to explicit arm or scope validation. Test stale scope, expired list, account switching and manual fallback in Openplanet; next IB2 after CI. No live pass or deployment claimed.

- 2026-11-29 IB2 source checkpoint: IB1 1ce279f 8/8. IG-A-03 and IG-REC-10/11 updated. IG-A-03a (TEST P0 WAIT Openplanet + isolated backend): zero/one/two credited options, no auto-selection, explicit @uncredited, expired preview, target/type edits and identity switch; backend affiliation loss between consent and upload; compare stored credited claim and original bytes. IG-REC-11a (TEST P0 WAIT Openplanet): restart with old consent/ack sidecars (missing credit versus explicit null), Unicode evidence byte/hash parity, lost ack retry, renewal/401 during delivery; no rewriting of sidecars, no automatic opposite-team credit, retain originals. IG-A-06 also covers reschedule between consent and upload; preview schedule is advisory, not atomic server scope precondition. No live execution; latest CI pending. Next IB3.

- 2026-11-29 IB3 source checkpoint: IB2 5980a40 8/8. IG-A-04 and IG-REC-10/11 updated. IG-A-04a (TEST P0 WAIT isolated Openplanet): track exact archived owner receipt, old ack missing credit, hash/length or claim mismatch, archive unconfirmed, all processing/team states, prior schedule, publication then hold/withdrawal/corrected result, scrim candidate/legacy result; verify no upload, no sidecar rewrite, no false credit or stale outcome. IG-A-04b (TEST P1 WAIT isolated Openplanet): one selected receipt, window closure/account switch/revocation during request, refresh while capture/upload pending, timeout/409/503 backoff, paused 403/404, resolved refresh after correction, older/malformed DTO and response bounds. Check coroutine scheduling/lock and absence of private status after identity changes. No live execution. Next IB4 after CI.

- 2026-11-29 IB4 source checkpoint: IB3 7d5086f 8/8. IG-REC-08a (TEST P0 WAIT Openplanet): orphan consent/receipt, corrupted local state, partial write/readback, reload with protected/paused flags, conflicting/missing pinned bytes and export failure; originals retained. IG-REC-10b (BUILD/TEST P0 WAIT disposable-fixture acceptance): retention preview default 30 and 7/14/90/forever, known acknowledgment age, old unknown timestamp, protected/unarchived/incomplete/conflicting files and clock rollback; implement safe cleanup executor only after verified file API and recovery design, test deletion only on disposable copies with confirmed archive. Actual cleanup remains OPEN, not delivered. IG-REC-11b (TEST P0 WAIT isolated Openplanet/backend): explicit pause/resume, persistent permanent error pause, pending retry and archived same-UUID reupload/lost response, identical receipt/hash/length/credit and unchanged ack, export Unicode byte equality, status polling/refresh/capture lock contention. IG-REC-09 size strategy still deferred to actual full-session measurements. No live execution. Next IC1 after CI; preserve IG across all integrations.

- 2026-11-29 IC1 source checkpoint: IB4 2282666 8/8. IG-CLIENT-01a (OPS/BUILD P0 WAIT operator verification): Worker/OPS same configured app+guild bulk overwrite, incompatible player roots; scrim actual environment unverified. Inventory actual application/transport and existing commands without secrets, agree authoritative manifest per app/guild, protect all deployment paths and dry-run before authorized registration. No live command writes. IG-CLIENT-01b (TEST P1 WAIT isolated Discord): signed active identity upcoming list, roster/leadership expiry, match-only pagination, expired/cross-actor cursor, other guild/unknown actor, 2000-character fallback, actual interaction response latency/3-second limit, canonical status parity (publication/hold/NCP/withdrawal), no private reason/identity or mentions. Existing /schedule and match actions preserved. IC1 CI pending; next IC2. No live execution.

- 2026-11-29 IC2 source checkpoint: IC1 cb2aab4 8/8. IG-CLIENT-01c (TEST P0 WAIT isolated Discord + approved pick-ban fixture): read page/turn/deadline, explicit false confirmation, stale schedule/generation/revision, simultaneous opposite turn, duplicate interaction ID, revoked/dual franchise assignment, expired action, incomplete vs locked selection; compare Activity and verifier lock. No automatic map lock or timeout fallback. IG-ROOM-04a (TEST P0 WAIT approved lineup + isolated Discord): participant per-map readiness, roster-only outsider, suspended/expired/changed account, stale room assignment, no provider credentials/access, native admission remains disabled. IG-CLIENT-01d (UX P2 OPEN): guided selection/confirmation instead of typed revisions if actual Discord UX needs it; preserve explicit CAS and authority. IG-CLIENT-01a registration blocker unchanged. No live tests. Next IC3 after CI.
