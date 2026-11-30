# Zenith restructuring — living roadmap

Start here for new development sessions. Preserve the original milestone IDs; subsystem documents are the technical source of truth. Do not infer absent rules from the MLE reference or synthetic test data.

## Development workflow

Work in complete numbered milestones where dependencies permit, with small coherent commits inside a milestone. Routine implementation, regression repairs and documentation do not need individual approval. Raise unresolved league policy, cross-domain architectural changes, infrastructure actions and genuinely blocking dependencies; continue safe independent work. Update this index, decision register and relevant subsystem documentation in the same PR. Separate planned, implemented (committed), validated (CI observed), commissioned (isolated end-to-end acceptance), released (production deployed). CI is not live acceptance.

### Mandatory per-turn handoff

User directive: update the living design documents at the end of every Zenith development turn, including read-only audits, plan changes, deferrals, and blocked implementation attempts. Record completed work and actual validation, the current branch/PR and last observed code checkpoint, unresolved blockers, the concrete next action, and changes to the overall roadmap/decisions. Update relevant subsystem documents in the same commit as implementation where practical. Review and maintain [IG gap/testing register](integration-gap-register.md) every turn; add or update unresolved work, uncertainties, dependencies, test outcomes and remediation, or state no changes if reviewed. Keep CI and actual isolated/live evidence separate. Do not claim a new commit's own SHA or CI result before observing it; use the prior validated SHA and mark new work pending. If repository access or a concurrent branch change prevents an update, report that explicitly in the response; reconcile before further writes. Do not create empty commits for unchanged facts: record meaningful turn outcomes in this index and use linked subsystem documents for details. Begin new chats by reading this index, latest integration handoff, affected subsystem docs, actual PR head and CI. Preserve milestone IDs and do not conflate implementation, CI validation, commissioning and release.

Active work: [draft PR #25](https://github.com/CornerJockeys/Zenith/pull/25), feature/p0-1-r2-recording-intake. Do not merge, deploy, migrate remote databases, enable queues/automation, or select production policies without authorization. The 2026-11-27 7h1 baseline 34b9823173327da5a74e6aed321f91b32a2e8e1f passed all seven CI workflows. Migrations through 0077 are committed; later remote application is not verified. Historical sandbox deployment reported in its runbook is not acceptance of current head.

## P0 — Foundations

| ID | Scope | Implementation checkpoint / remaining |
|---|---|---|
| P0-1 | Recording intake and storage | Foundation closed; [storage](recording-storage-architecture.md), durable delivery and recovery require actual integration acceptance. |
| P0-2 | Isolated testing infrastructure | Foundation closed; [sandbox runbook](sandbox-testing-runbook.md), current integration not commissioned. |
| P0-3 | Scheduling and fixtures | Foundation closed; [calendar and fixtures](season-calendar-and-fixtures.md), [scheduling](scheduling-and-testing-modules.md); live acceptance pending. |
| P0-4 | Zenith Recorder | Foundation closed; [recorder requirements](../zenith-recorder/REQUIREMENTS.md); Openplanet compilation/runtime and multiplayer acceptance outstanding. |
| P0-5 | Match processing and verification | Foundation closed; [verification](match-verification-pipeline.md), [acceptance handoff](p0-5-acceptance-handoff.md); publication remains guarded. |
| P0-6 | Shared league data engine | Foundation closed; [data engine](p0-6-league-data-engine.md); correction/rebuild and live acceptance dependencies. |
| P0-S | Suspensions and substitutions | Foundation implemented; [restrictions and substitutions](p0-s-suspensions-and-substitutes.md); independent personal restrictions and reviewed eligibility remain in effect. |
| P0-7 | Scrims, ratings, salaries and eligibility | Through 7h1 validated at baseline; 7h2/7i/7j guarded panel/control batch passed all seven CI workflows at 91c0a767b6954809d24e0df167565210e50b5b5b; authoritative source, approved rule choices, and live acceptance remain open. [Economy](p0-7-scrim-economy.md), [scrim checklist](SCRIM-SYSTEM-V1-CHECKLIST.md). |
| P0-8 | Corrections and reconciliation | Independent foundation validated at a46a7b6 (7/7 CI); immutable holds, reviewed match/usage supersession, disputed receipts, scrim candidate successors, economic and historical assessment history, bilateral NCP withdrawal, correction-aware match-day status. Remaining source/policy-dependent implementations open; [corrections and handoff](p0-8-corrections.md). |
| P0-9 | Room management / pick-ban | 9a validated; 9b execution and closure foundations validated at 8f4d26e (8/8); close fence and authorized controls in progress. [Room management](p0-9-room-management.md). Recorder integration, provider execution, access, pick-ban and commissioning open. |
| P0-10 | Integration and live acceptance | Planned; [acceptance gate register](p0-10-acceptance-gates.md) preserves unresolved implementation, policy and commissioning dependencies. |

## P1 — Advanced league features

The latest recoverable numbered prior plan is listed below. This is a roadmap reference, not a claim of implementation or adoption of detailed rules. P1-7 is reserved; exact original scope has not been recovered and must not be invented.

| ID | Scope |
|---|---|
| P1-1 | Advanced analytics ([backlog](p1-advanced-analytics-backlog.md)) |
| P1-2 | Data Hub |
| P1-3 | Player-facing experience (including scouting/report cards) |
| P1-4 | Broadcast and production |
| P1-5 | CIC and advanced integrity tooling |
| P1-6 | Franchise operations |
| P1-7 | Original scope unverified — preserve identifier |

## Architecture and decision register

- [Architecture index](architecture.md); [API architecture](API-ARCHITECTURE-V1.md); [beta bot/Activity scope](beta-bot-app-build.md).
- Official competition scope is 2v2, three rostered players per franchise/skill division. Generic format parsing is not approval of other competitive formats.
- Preserve raw evidence and receipt provenance, including duplicates and contradictory submissions; identical bytes are not proof of independence. Observations are not authoritative results. Exclude non-scoring rounds from official stats but preserve their evidence.
- D1/R2 evidence, Postgres coordinator state, provider identifiers and policy/roster revisions have separate responsibilities. No guessed historical facts, no raw overwrites. Corrections append audited supersession.
- Original competitive week and actual scheduled/played timestamps remain separate. Eastern civil calendar dates govern eligibility windows and snapshots.
- Salary is independent of private Elo. No guessed values, thresholds, cap numbers, conversion divisor or carryover. Current assigned salary is not a weekly cap snapshot.
- Reviewed eligibility remains the official source where configured. Scrim point previews are personal, not an adopted slot inheritance or automatic suspension/reinstatement rule. Unknown is not zero or cleared. Moderation remains independent.
- P0-7 outstanding decisions: authoritative scrim source and independent evidence; scoring and DNF/tie/participation treatment; approved validity, Elo, salary and cap models; queue eligibility awards, required points, lifetimes and inheritance; exact automatic eligibility/reinstatement and correction policy. No fixed future scrim count inferred from mixed point awards.
- P0-8 must handle stale accepted results, dependent ledger replay, correction/supersession and eligibility invalidation; P0-9/10 must establish and test the authoritative source before commissioning.
- Deferred admin/review UX and sandbox acceptance must be checked against the detailed subsystem docs. This index does not override existing safety gates.

## Current handoff — 2026-11-27

7h2/7i/7j implementation batch: explicit read-only eligibility decision boundary; authenticated role-scoped player/team panels with reviewed state, candidate points/count/deficit/expiry, and assigned salary; advanced admin economy controls reuse existing domain routes and confirmation/revision requirements. No new authority or credit writes. See P0-7 doc for limits and regression coverage. CI for this batch pending at commit; record observed results separately. Next: complete remaining policy/source-dependent P0-7 work when prerequisites exist, while starting independent P0-8 corrections design/implementation. No production action authorized.

### P0-8 checkpoint — 2026-11-27
P0-7 guarded panel/control batch 91c0a76 passed all seven CI workflows. P0-8 migration 0078, correction review API/admin controls, disputed source invalidation and offline replay preview added. CI pending for new head. Original artifacts/ledgers preserved; replacement supersession, persisted replay, and already-served sanction/eligibility/cap correction remain open. See [P0-8 corrections](p0-8-corrections.md). No remote migration or deployment.

### P0-8 supersession checkpoint
Initial correction batch d7f7e9d passed all seven workflows. 0079 adds strict passing-verification match successor publication and per-successor reviewed usage, preserving original events and allocations; source disagreements, NCP reversal, scrim replay and remaining policy-dependent corrections still open. New CI pending. See [P0-8 corrections](p0-8-corrections.md). No remote migration or deployment.

0079 initial CI found one replacement test required refresh of the post-publication case. Follow-up preserves the guard, refreshes the fixture and adds clearer verification status and suspension credit protection. Follow-up CI pending.

### P0-8 scrim correction checkpoint
0079 follow-up 28cb39e: seven CI workflows passed. 0080/0081 add independent candidate-review successor lineage and persisted source-pinned non-authoritative season reconciliation plans. Accepted scrim result replacement and official economic replay promotion remain locked pending approved source; no speculative adjustment, salary or eligibility changes. CI pending. See [P0-8 corrections](p0-8-corrections.md).

### P0-8 disagreement correction checkpoint
0080/0081 follow-up b0ae778: all seven CI workflows passed. 0082 adds explicit independent adjudicated match replacement with complete receipt dispositions and preserved original verifier verdict. CI pending. NCP/historical reconciliation still open.

### P0-8 NCP checkpoint
0082 adjudication: seven CI workflows passed. 0083 adds bilateral NCP withdrawal and immutable decision lineage. Withdrawn result remains explicitly unresolved, source held; no automatic fixture reschedule or sanction reversal. UI integration and CI pending. Historical correction policy decisions remain open.

0083 follow-up: Activity admin and team controls added; new CI pending. Withdrawal remains unresolved pending a separately reviewed fixture resolution.

0083 match-day fixture now loads the complete migration sequence after CI caught missing correction tables in its partial schema. Latest CI pending.

### P0-8 historical accounting checkpoint
0083 follow-up f06ee8b passed all seven workflows. 0084 adds persistent historical match sanction/eligibility and salary-cutoff/cap comparison reviews, without retroactive promotion. Source/hold/generation CAS and immutable history. Remaining P0-8 closeout: user-facing canonical result audit, integration coverage, explicit decisions/acceptance handoff for real historical corrections. CI pending.

0084 follow-up: canonical current-event match-day result status uses the standings adapter, shows revision and hides unresolved scores; new regression assertions. CI pending. Official historical policy promotion and full live acceptance remain open.

### P0-8 closeout candidate
0084 historical accounting c1021de passed all seven workflows. Canonical match-day result status and restored Match-Day markup are committed; final CI pending. Read the [closeout gate and dependencies](p0-8-corrections.md) before advancing. Foundation is not commissioned: official economic replay/accepted scrim successor, historical policy actions, fixture outcome transitions and integrated acceptance are still open. Do not erase or renumber these dependencies when starting P0-9. No merge, remote migrations or deployment.

### P0-9 start
P0-8 final head a46a7b6 passed all seven workflows. Independent foundation closed, not commissioned; outstanding obligations retained. 0085 begins immutable room report history, stale scope checks and coordinator/admin boundaries. No provider write or access activation. CI pending.

9a follow-up: recorder and match/scrim verifier context integrated with reported room history, stale-scope and authority review findings, admin JSON report controls. Latest CI pending; provider execution is still uncommissioned.

9b first slice: repair recorder DTO regression, checkpoint-capable Club provider and exact-ID resume, readiness fail closed. PostgreSQL execution journal integration follows; CI pending.

9b PG0093: execution checkpoint/immutable journal, uncertainty and exact-ID recovery, regression workflow expanded. Unknown creation and crashed in-flight attempt remain blocked. D1 synchronization and teardown pending. CI pending.

P0-9a recorder DTO regression resolved (3875588 original seven checks green). Newly triggered OPS workflow hit TypeScript executable permissions; follow-up invokes compiler through Node. Production provider execution remains disabled. Latest CI pending.

9b synchronization boundary: PG stable request/predecessor and D1 generation CAS, exact retry across unrelated generation changes, no competing assignment rebase. SQL checkpoint source defect repaired; CI pending.

9b PG0094: durable ordered room report delivery, exact predecessor, deterministic retry, no provider actions or secrets; unscheduled until close/teardown ordering is implemented. 2999d9f 8/8 CI; latest pending.

9b PG0095: explicit interrupted-worker reconciliation with immutable operator review and exact journal CAS; unknown provider outcome stays blocked, known identity recoverable. Operator authentication and verified worker shutdown remain commissioning prerequisites. eeeda32 8/8 green.

9b: confirmed Club teardown adapter, exact activity readback before/after write, no closure inferred from absence; live provider shape uncommissioned.

9b PG0096: durable one-shot teardown claim and immutable observations; terminal scrim and exact identity required, uncertainty resolved by readback only. D1 closure and authorized operator controls remain pending.

9b PG0097: forward confirmed teardown as D1 closed assignment, revoke stored join link at claim; preclosure delivery ordering, operator authorization and live commissioning outstanding.

9b PG0098: local immutable recording close fence and acknowledged preclosure room lineage; exact D1 validation follows. 8f4d26e 8/8 CI.

9b D1 0086: atomically close recording intake against frozen exact room lineage and persist receipt; PG checks exact acknowledgment. Legacy no-room close compatibility retained. CI pending.

9b room report worker scheduling integrated behind explicit disabled-by-default opt-in; no provider writes. P0-9b authorized recovery controls and live commissioning remain open.

P0-9b closure fence validated at 683697c (8/8); opt-in reporting scheduler committed. P0-9c independent access-policy preview contract started; no native access or rule adoption. Authorized operator controls and full provider commissioning retained.

P0-9b opt-in reporting scheduler validated at 8e58e3b (8/8). P0-9c preview committed at 792b68e; CI pending. P0-10 [acceptance gate register](p0-10-acceptance-gates.md) added to separate implementation blockers, rule decisions and isolated acceptance from release. No P0 closure claim.

9c D1 0087: audited room access drafts and canonical frozen-scrim identity/map preview; no adopted policy or access authority. e8a6b1c 8/8 CI. Match binding, native evidence and operator controls remain open.

9d pure explicit pick/ban draft engine started: ordered pool/turns, exact revision, deadline, optional explicit remaining-map decider, no auto timeout choice or official map authority. Zenith canonical map catalog empty. Persistent match draft and team authorization remain open.

9d D1 0088: persistent dry-run pick-ban history from canonical active round pool; exact request retry and schedule scope, no official selection or team authority. 0087 test fixture admin corrected. CI pending.

9c/9d Activity advanced admin routes surfaced for access drafts and pick-ban dry runs; historical scope read and frozen-scrim preview. Native access, authorized recovery and official team/map binding remain open. CI pending.

9d 0089: opt-in team pick-ban journal and authenticated Activity API, explicit approved rules and positions, season map count, distinct team authority and no dry-run promotion. Official map binding next. CI pending.

9d 0090: completed team pick-ban map lock, verifier ordered-map binding and room report guard; no actual match policy enabled. CI pending.

9d: Activity team turn controls and admin session/lock view integrated; browser acceptance remains pending.

9e: secret-free room outbox projection, participant-scoped access status and per-map lineup restriction; no actual join grant until independent provider commissioning. CI pending.

9b provider worker advisory lock and interruption review conflict guard; explicit deployment shutdown still required after connection loss. CI pending.

9b 0091: authenticated short-lived interrupted-worker authorization and local offline mark-uncertain command; PG scope/journal CAS and execution lock, no provider calls. Actual worker shutdown and live recovery/deactivation controls still require commissioning.

9d team/lock/Activity implementation validated at 3bbab22 (8/8). 9e participant status and nonsecret events, 9b scoped offline interruption authorization and execution lock, 9f provider-neutral observation comparison committed; no live authority. Remaining acceptance gates in P0-10 register; latest CI pending.

### P0-9 independent closeout — 2026-11-28

Observed 9dc239a: all eight CI workflows passed. Team pick-ban/map lock, nonsecret general events, participant access status, offline interruption authorization and provider-neutral evidence comparison are validated foundations; none commissions native access, live recovery or official result authority. P0-7/8 already contain guarded atomic Elo and credit application contracts, correction lineage and reconciliation previews; official promotion remains dependent on source and approved policy. Added a count-only historical outbox audit query and commissioning procedure (see P0-9/P0-10); no database audit executed and no exposure conclusion. Preserve all P0 carry-forward and P1 identifiers. Next independent work: isolated query regression, browser acceptance preparation, bounded reconciliation coverage and source-independent negative cases; do not invent rule decisions or enable official promotion. No merge, deploy, remote migration or provider action.

9e audit follow-up: isolated PostgreSQL regression added to the existing CI suite; exact literal topic prefix, shape and count checks, no real records inspected. CI pending.

0723daf historical outbox audit regression passed 8/8. 9f exact optional current-run finish time/placement extraction and comparison now committed; older missing facts require review, disagreements block, bestTime never substituted. No native mapping inferred or competitive credit enabled. CI pending. Reconciliation pagination/materialization remains open.

## Current integration handoff — 2026-11-29

Baseline 49ecfd7 passed all eight CI workflows (exact explicit timing/placement comparison). Client audit inspected recorder source and contracts, production/community plugin boundaries, Worker interaction handler, standalone OPS/scrim bot sources, Activity controllers and backend services. User approved transition to client integration and deferral of larger reconciliation pagination/materialization until actual populated data justifies it. Existing limits remain fail closed; P0-7/8 authoritative accepted successors, economic correction promotion and all source/policy/acceptance obligations remain open. No completed live tests, release or new policy adoption. Existing 2v2/three-rostered-player competitive scope remains unchanged. P1 identifiers unchanged.

Overall path: [client integration roadmap](client-integration-roadmap.md) A shared contracts -> B recorder -> C Discord match operations -> D scrim experience -> E Activity completion -> F isolated commissioning. Independent PROD and COM expansion stays with existing P1 milestones. [Plugin protocol](plugin-protocol.md) now records actual existing routes and proposed A contracts separately. Recorder/OPS stale READMEs and historical beta architecture clarified. Next action: Integration A1 authenticated, bounded session discovery, shared domain read with transport-specific authorization, explicit scope and environment fences, deterministic ordering and no loss of manual/uncredited intake; add regression tests for cross-player/league/environment access, ambiguity, stale room assignment and coverage. Then A2 attribution options and A3 owner receipt/publication status plus A4 contract consistency. No runtime change in documentation checkpoint. No merge, remote migration, deployment, credentials or provider operations authorized.

### Integration A1 — 2026-11-29

277c2c6 documentation checkpoint passed 8/8 CI. A1 first implementation: shared discoverPlayerSessions read plus device-bound GET /v1/recorder/sessions in production and commissioned sandbox routers. Active registered identity; current active-season franchise affiliation (roster or actual GM/AGM/captain) for scheduled/played fixtures from 24h prior to seven days ahead; exact registered participants for collecting or recently closed scrims (24h). Ten rows/page with deterministic time/type/ID order and explicit continuation; five-minute cursor pinned to actor, league, environment, as-of and observed verification generation; each page re-evaluates scope and checks repeated reads. Cursor is not authority, live listing is not a globally immutable snapshot. Only current reported room summary; stale/uncertain identities suppressed, legacy/manual lookup retained, no automatic binding or join grant. No changes to manual intake, credit, queue or provider authority. Regression added to full-schema suite; CI pending. Next: observe CI and repair if needed, then A2 attribution options.

### Integration A2 — 2026-11-29

A1 87aa124 passed all eight CI workflows. A2 implemented shared match attribution options and device-bound GET /v1/recorder/matches/:id/attribution, scoped to registered identity, league and sandbox season. Existing receipt authorization determines credited roster/staff choices; explicit @uncredited claim lies outside normal recorder franchise-key syntax and can never receive team credit. All choices require user confirmation; preview is not authority; receipt creation re-evaluates affiliation and preserves original retry attribution/credit. Match archive ack now includes creditedFranchiseKey (nullable). No mandatory discovery gate or change to manual submission or scrim scope. Discovery continuation now checks timed affiliation against current request time instead of frozen window. Full-schema regression added; CI pending. Next observe CI, repair if necessary, then A3 owner-only receipt and canonical verification status. Plugin UI selection, pinning and support for @uncredited remain Integration B; no deployment or policy activation.

### Integration A3 — 2026-11-29

A2 6a3c537 passed 8/8 CI. A3 implemented shared readOwnedReceiptStatus and authenticated GET /v1/recorder/{matches|scrims}/:id/receipts/:receiptId in production and commissioned isolated sandbox. Exact receipt ownership plus current authenticated identity, league/session/season scope; no other player's raw bytes, identity, staff findings or private object key. Recorded archive metadata/hash/length is not a fresh byte integrity check. Match receipt scope, timing, processing, current/stale verification and aggregate submission progress are separate from official publication; canonical match result service reused for holds, replacements and withdrawn NCP. Scrim review metadata is explicitly recorded/stale/held, never official credit; legacy accepted rows unconfirmed. Regression in migrated schema includes owner rejection, device revocation, match and scrim archive status, pass before publication and canonical result parity. CI pending. Next observe CI and repair, then A4 contract consistency, including sandbox route tests, stale/expiry and ambiguous cases, and client wiring plan. No migration, provider writes, deployment, policy activation or plugin UI changes.

### Integration A4 — 2026-11-29

A3 0877213 passed all eight CI workflows. A4 shared recorder data dispatcher now used by production and commissioned sandbox (discovery, selected context, attribution, owner receipt, upload); exact routes, method errors, no-store and sanitized unexpected-failure response. Selected context adds scopeToken (match schedule version or frozen scrim plan), repeated read/generation checks and final device reauthorization; reported/legacy room history retained as evidence, explicit no join/auto-binding. Intake rejects unexpected query parameters, rechecks device after bounded body read and enforces sandbox-weekend season before writing receipts/objects. Full-schema regression exercises shared dispatcher and actual sandbox handler, commissioning gate, operator vs device authorization, wrong method/query, other owner, out-of-season match/scrim upload rejection and explicit uncredited archive/status roundtrip. CI pending; do not mark A fully validated yet. Remaining A limitations: live list not immutable, current match context intentionally broader than discovery; no claimed authority from room facts; upload is not an atomic cross-storage auth transaction; live Openplanet/Discord/provider acceptance pending. Next observe CI and fix failures, then B1 session discovery/selection and selected-context scope UI; B2 attribution and immutable consent compatibility; B3 owner receipt/status, B4 local management and package/acceptance preparation. No migrations, deploy, merge or rule activation.

### Integration G — 2026-11-29

User approved Integration G (IG): [living gap, testing and remediation register](integration-gap-register.md), maintained from now alongside IB–IF. IF/P0-10 owns isolated commissioning and integrated execution; IG records unfinished implementation, test unknowns, policy/data/operations dependencies, observations, defects, regression/retest and closure without renumbering original milestones. A4 a0b2880 passed all eight CI workflows; IA fully CI validated, not live commissioned. Initial register seeded from P0 subsystem docs and A contracts; not exhaustive, no live results fabricated. Next IB1 discovery/selection; update IG during every meaningful development turn, including new deferred/unknown items and test evidence. No runtime changes, remote migrations, deployment, provider actions or policy activation.

### Integration B1 — 2026-11-29

IG creation checkpoint 5d010b2 passed 8/8 CI. IB1 implements development recorder 0.0.5 source: new SessionDiscovery.as in existing Capture window, explicit refresh and next-page (10 per page), bounded response/cursor/schema checks, account/device/generation and 60-second list freshness, sandbox-only season, advisory exact native login comparison, explicit selected match/scrim context and scope comparison. No automatic arm, room grant or inferred native identity; stale selected scope requires fresh selection or explicit manual fallback. Existing raw capture/journal and upload consent remain independent. Manual label edits invalidate cached context. Package requires new source; CI pending, actual Openplanet compile/runtime and multiplayer not tested. Engineering choices: manual refresh rather than unattended polling; UTC epoch display pending friendly date formatting and live UI feedback. Next observe CI, repair if needed, then IB2 attribution choices and immutable consent @uncredited compatibility. IG-A-01/02 and IG-REC-01/06/10 updated; no remote deployment, policy or migration.

### Integration B2 — 2026-11-29

IB1 1ce279f passed all eight CI workflows (source package, not runtime compilation). IB2 implements development recorder 0.0.6: per-recording fresh authenticated attribution preview, explicit franchise or @uncredited choice, no automatic default even with a single option, owner/device/account/generation/target pin and 60-second preview freshness, clear choices on target/type changes, retain original capture hint and display changed destination/revision warnings. Scrims have no franchise selection. New consent pins exact existing UUID/bytes/hash/mode/target/owner/origin/claim and optional preview schedule version; historic consent files remain accepted without rewriting or requiring a new preview. Upload revalidates identity around response, and persists server-reported nullable creditedFranchiseKey when present; old acknowledgments remain compatible (unknown credit, not presumed uncredited). Preview is not a credit guarantee, and consent schedule hint is not an atomic server precondition; preserve late evidence/review. Engineering choice: new match consent requires fresh backend options, outage leaves recording local or manual Discord path; no arbitrary typed claim. Actual AngelScript compile, JSON missing/null semantics and in-game UI, old sidecar restart, account switch, Unicode byte/hash roundtrip and lost-ack tests remain IG. CI pending. Next verify CI then IB3 owner receipt/status polling and presentation. No migrations, deploy, policy change or live test.

### Integration B3 — 2026-11-29

IB2 5980a40 passed all eight CI workflows (source package only). IB3 development recorder 0.0.7 implements ReceiptTracking.as and Recordings-window owner receipt status: one explicitly selected archived receipt at a time; exact current linked identity/device/generation, local consent scope and known receipt ID; bounded response validation including archive hash/length, claim/credit and result states. Read-only GET; never reupload on status failure, rewrite consent/ack or infer quorum/credit. Match processing, team progress, verification, canonical publication/NCP/hold/withdrawal and stale scope separately displayed; scrim review never competitive credit. Refresh while window open and not capturing: 30s unresolved, 120s resolved (corrections can follow), 5–300s retry for transient failure, pause on auth/permission/not-found/contract errors; explicit refresh, stop and identity change clear live view. Existing delivery prioritized; one shared delivery lock, no status persistence; older ack without credit can show backend credit in live view. Engineering defaults are not league rules. CI pending; actual AngelScript compiler/JSON semantics, coroutine scheduling/lock contention and in-game status UX remain IG. Next observe CI then IB4 protected local recording management and testing package. No deployment, migrations, rules or live tests.

### Integration B4 — 2026-11-29

IB3 7d5086f passed all eight CI workflows (source package only). IB4 development recorder 0.0.8 adds LocalRecordingManager.as: append-only local protection/pause state, exact JSON export to separate storage folder with byte readback, owner-scoped pending retry/resume and one-shot archived re-upload using original UUID/bytes/claim/destination, immutable prior acknowledgment, orphan consent/receipt detection, durable pause on definitive HTTP failures and synchronous delivery lock reservation. New acknowledgments record local acknowledgment timestamp; legacy missing time stays unknown. Existing requested retention options 7/14/30/90 days or indefinitely, default 30, protected/unarchived/incomplete/invalid/unknown-age retained. Retention is preview only: deletion and automated cleanup deliberately NOT implemented/enabled before Openplanet disposable-fixture acceptance; IG-REC-08a/10b/11b track missing cleanup executor and live checks. Export selected valid original/pinned snapshot only; conflicting/orphan records require manual recovery, no destructive repair. Local journal bounded to 1024 revisions, malformed state fails closed; file-system interruption/Unicode/path API semantics, reupload and persistent pause must be tested live. No actual compiler/runtime testing. Next observe CI, repair if needed, then IC1 Discord command ownership and match discovery/status. IB source integration delivered with explicit retained cleanup gap; no production release, deployment, migration, policy or provider action.

### Integration C1 — 2026-11-29

IB4 2282666 passed all eight CI workflows; IB source validated, live compile and retention cleanup outstanding. IC1 adds Worker /match upcoming (recent 24h to next seven days, active registered roster/leadership, deterministic 10-row match-only pagination with filter-bound cursor; /schedule unchanged), ephemeral sanitized status using existing match-day state and actual R2 binding for canonical results, evidence progress and correction/NCP distinction; no actor IDs/reasons/private receipt metadata, mentions disabled. Existing team writes retain domain authorization and refresh status after success. Signed interaction and migrated-schema tests added; CI pending. Command audit found Worker and OPS scripts target same configured application/guild and bulk replace incompatible sets, all three define player; scrim environment identity unverified. Worker refuses unexpected guild commands before bulk replacement, but same-name conflict and legacy deployers remain unresolved. No actual Discord registration/deploy or policy adoption. IG-CLIENT-01a blocks registration until verified ownership/manifest; IC1 list uses existing bounded time window, manual cursor and known-match status retains league-guild visibility. Next verify CI then IC2 team pick-ban/room readiness, with live Discord 3-second response/latency and pagination UX acceptance still open.

### Integration C2 — 2026-11-29

IC1 cb2aab4 passed all eight CI workflows. IC2 Worker adds /match pick-ban [page], /match pick-ban-act (match, schedule, generation, revision, side, action, map, confirm), /match room. Signed interaction ID becomes stable domain request ID; explicit confirmation and exact displayed revisions, no automatic rebasing, domain turn/authority/deadline/pool validation and independent map lock retained. Active identity and testing season fence in adapter; ephemeral no-mention responses, eight map keys per page, selected order after completion. Room uses existing participant-specific per-map lineup/restriction/readiness service, no join credentials, grant, provider write, admin lock or policy adoption. Migrated schema regression exercises confirmed action, wrong side/stale revision, duplicate interaction, lock distinction, unconfigured match room denial and pagination; CI pending. Engineering choice: explicit typed revision/map fields as safe initial transport; guided Discord controls and three-second latency acceptance open in IG. Registration ownership blocker remains; no remote registration or deployment. Next verify CI then IC3 notifications/corrections/NCP handling.

### Integration C3 — 2026-11-29

IC2 e90df56 passed all eight CI workflows. IC3 adds Worker /match ncp-withdraw-vote (exact proposal/team/decision/confirmation, active identity, existing immutable bilateral vote service); /match status shows proposal/votes without actors or private reasons, ready-for-review vs withdrawn-unresolved, no admin proposal/finalization from Discord. Existing check-in, schedule, missing/overdue recording and initial NCP notices reused, not duplicated. New migration 0092 match_result_notices and gated cron processor: unique current source event + correction/result/withdrawal revisions; explicit production opt-in ZENITH_MATCH_RESULT_NOTICES_ENABLED and positive ZENITH_MATCH_RESULT_NOTICES_SINCE cutoff required; no defaults enabled. Queue current publication/hold/reaffirm/replacement/withdrawal only, not initial NCP. Canonical outcome read with bucket and revision recheck, suppress stale rows, no unconfirmed winner, existing configured scheduling channel, sanitized content/no mentions, bounded attempts/leases; definitive rate limit retries, ambiguous POST/expired sending lease quarantined uncertain without automatic retry, stable Discord nonce best effort. Latest transition coalescing intentionally not a historical notification feed. No guarantee of atomicity across D1 and Discord; operator review of failed/uncertain delivery and channel/nonce/latency acceptance remain IG. Synthetic migrated-schema withdrawal and notice gate/dedup/ambiguous recovery tests added; CI pending. Migration source only, not applied remotely. No live registration, deploy, policy or notification activation. Next verify CI then IC4 command consistency, safe registration dry-run and handoff.

### Discord channel configuration decision — 2026-11-29

User requested admin-configurable Discord channels instead of supplying channel IDs at the end. Existing scheduling channel runtime setting/admin control confirmed in source. Adopt [Discord channel configuration](discord-channel-configuration.md) as required IE deliverable, with IC4/ID inventory and IF isolated acceptance. Allow shared compatible destinations, preserve restricted guild/visibility and current routes until explicit validated change, admin-only audit/revision/clear/test controls and backend-owned Worker/OPS/scrim consumption; channel assignment never enables automation. No IDs needed now; final channel count depends on administrator's organization and confidentiality constraints. IC3 1a599e6 passed 8/8 CI. Documentation-only checkpoint; no runtime setting changes, code implementation, live Discord reads/writes, migration or deployment. Next IC4 as planned.

### Manual-room recorder dependency and admin layout clarification — 2026-11-29

48a67d4 (channel configuration plan) passed all eight CI workflows. User prefers channel assignments integrated into existing admin organization; activity/src/admin.ts already has Discord admin area and League server Discord mappings. Extend it, grouping channels by guild/purpose alongside existing role configuration; separate tab only if existing organization cannot support a usable layout. User clarified manual-room recorder path: direct Zenith-to-Nadeo API connection/automated provisioning is not required to capture locally observed gameplay in manually prepared online rooms, archive via Zenith API or retrieve receipt status. Current 0.0.8 manifest uses MLHook/MLFeedRaceData, GameplayCapture explicitly arms in an online room and observes native ServerInfo/gameplay; Pairing connects to Zenith test Worker, not Nadeo API. Automatic discovery/arming not implemented; normal Trackmania online connection and live Openplanet compilation/observation acceptance remain necessary. Preserve deferred room automation, independent native provider evidence research and related IG items; do not make provider provisioning a prerequisite for manual-room capture acceptance. Separate manual-room capture/archival tests from later provider provisioning/access/teardown acceptance. Current recorder journal parser is observation-only, reconciliation excludes it from scoring quorum, automatic publication requires confirmed expected server login and accepted parser (allowlist empty), missing expected login triggers review, and scrim scoring adapter rejects raw zenith-recorder journal. Manual-room official verification therefore needs validated scoring extraction, approved source/identity/room association and real independent opposing evidence, trusted completion and other existing gates; no new source policy, bypass, automatic publication or scrim competitive credit approved by this discussion. Explore manually registered expected room identity bound to fixture revision, not fabricated provider authority; independent authenticated native evidence remains separately valuable and currently required for affected scrim promotion. No code changes, live tests, migrations, deployment or provider actions. Next IC4 as planned; IG-REC-12 tracks manual-room acceptance and IG-MATCH-04/07, IG-SCRIM-02 retain parser/source obligations.

### Integration C4 — 2026-11-29

User sets operational baseline: local replay JSON submitted through Discord /replay submit; preferred plugin capture and automatic delivery after explicit consent, same authenticated receipt/private R2/parser/verifier pipeline, no dependency on direct Nadeo integration for baseline. Keep existing file format/source acceptance gates, two independent opposing team evidence, no automatic publication or revised scrim policy adopted. IC4: ba84d0b 8/8 CI. Manual handler removes hardcoded dump guild coupling (actual signed league guild provenance), supports @uncredited, stricter attachment metadata/byte checks, bounded CDN fetch, rechecks authorization and testing season scope, reports actual archived claim/credit/hash/length and distinguishes evaluation from publication. /replay status uses shared owner receipt DTO for manual or recorder receipts; ephemeral, exact actor ownership, no reasons/raw data. Existing manual files remain supported; malformed evidence retained and reviewed. Worker/OPS/scrim registration scripts now offline --dry-run inventories only, no network or tokens, all writes fail closed until operator-approved authoritative manifest/transport ownership; corrected stale scrim npm script target. No actual Discord registration or live test. Synthetic migrated-schema manual byte/archive/uncredited/owner status and offline manifest checks added, CI pending. Manual baseline still needs real supported JSON export sample/accepted parser and live Discord attachment/latency tests; native .Replay.Gbx binary ingestion not implemented. Retain IG for provider automation, recorder scoring, competitive scrim source, channel inventory and admin settings. Next observe IC4 CI then ID1 scrim lifecycle/source audit and player status. No remote migrations, activation or deployment.
