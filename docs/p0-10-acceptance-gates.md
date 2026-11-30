# P0-10 — Integration acceptance and P0 closeout gates

This register supplements the living roadmap and subsystem documents, not a replacement for them. It does not adopt league rules or commission an external provider. P0 code foundations, approved policy, isolated acceptance and production release are different milestones.

## Validated baseline

- 8f4d26e: eight CI workflows passed, including PostgreSQL interruption/teardown and confirmed closure delivery.
- 683697c: eight CI workflows passed, including the PostgreSQL and D1 recording close fences.
- 8e58e3b: eight CI workflows passed, including opt-in reporting scheduler. Room provider automation and reporting opt-in remain disabled by default.
- 792b68e: shared room-access preview committed, CI pending at this checkpoint. No native access grant or provider contract adoption.

## Remaining implementation gates

| Gate | Required output | State |
|---|---|---|
| 9b | Authorized operator control plane for scoped review/recovery/teardown; verify actor, actual worker quiescence, immutable review and safe retries | Service foundation validated; authorized control plane open |
| 9c | Versioned canonical access policy binding, independently commissioned Competition/Club capabilities, lineup/spectator authorization, native readiness | Preview only; policy and provider evidence open |
| 9d | Frozen map pool and match-specific pick/ban state machine; deadline, turn order, timeout and map-selection rules explicitly approved; no provisioning from unresolved picks | Open |
| 9e | Scoped join credentials and staff/player controls; no secrets in general recorder context, logs, outbox or public DTOs; recovery and revocation | Open |
| 9f | Exact observed provider identity and independent ordered results/participation evidence reconciled against raw receipts | Open |
| 7/8 carry-forward | Authoritative accepted scrim successors, cross-session corrected Elo and points promotion, salary/eligibility review and historical accounting policy, correction/withdrawal outcome paths | Guarded previews/reviews; official promotion open |

## Decisions and external dependencies

No inherited MLE rules or guessed native API response shape. The actual Zenith test club and credentials, room settings, access policy, spectators/substitute/start controls, pick-ban format/order/timeout choices, authoritative scrim result source, DNF/tie/participation treatment, Elo and salary policy, cap and eligibility award/lifetime rules, suspension/credit and historical correction treatment need explicit confirmation before enabling their affected paths. Prior generic Club room lifecycle evidence is not Competition whitelist, Ready Manager or independent result evidence.

## Isolated end-to-end acceptance matrix

Run only on a deliberately commissioned test environment. Record commit SHA, schema versions, policy revisions, provider/test-club identity (no secrets), fixtures, evidence hashes, expected vs actual outcomes and unresolved failures. A passing mock or package build is not a live pass.

| Area | Acceptance evidence |
|---|---|
| Isolation | Test-only D1/R2/PG, Discord guild and Nadeo test resources; production routes, cron, notifications and credentials remain separate |
| Recorder | Compile/runtime in Openplanet; two players finish/disconnect; warmups, respawns, same-map restart, spectators, map changes, recovery, explicit consent; original bytes and receipt provenance retained |
| Scheduling | Actual and original competitive week, authorization, both-team votes, stale schedule revisions, rescheduling/withdrawal review and Discord/Activity consistency |
| Provisioning | Frozen exact map order and participant identities; exclusive claim; interrupted create before/after checkpoint; known-ID recovery, unknown-ID block; no duplicate rooms or blind name matching |
| Access and readiness | Actual account whitelist, race sides, unauthorized spectator/substitute denial, ready manager, reconnect and roster revision changes; inspect provider readback independently |
| Teardown and intake | Explicit inactivity readback, lost teardown and close responses, ordered PG-to-D1 delivery and exact retry; verify local join access revoked and historical room identity retained |
| Official match verification | Independent opposite-team receipts, no duplicate-hash quorum, conflicting copies retained, stale scope/room mismatch blocked; canonical publication and standings/usage/playoff projections |
| Scrim evidence/economy | Independent provider participation and ordered rounds, valid frozen scope and policy; unknown/DNF/tie treatment approved; no credit for development evidence or unapproved source |
| Corrections | Hold and supersede with original evidence intact; replay all dependent later ratings/points atomically, handle historical salary/eligibility and already-served restrictions per approved rules |
| Activity and Discord | Role-scoped views and actions in actual clients; no private ratings or credentials to unauthorized actors; delivery/retry and staff controls |
| Operations | Restore/recovery runbook, migration order, deployment compatibility, no stale data promotion, review audit and rollback/disable switches; documented remaining exceptions |

## Exit criteria

Do not label P0 complete while required implementation gates or adopted-policy decisions remain open. Do not label P0 commissioned until the isolated matrix has actual evidence and all blocking failures are resolved. Do not merge, deploy production, run live provider writes, apply remote migrations or turn on production automation merely because CI is green. Production release is separately authorized.

The P1 IDs and advanced-feature scope remain unchanged; P1 work must not erase P0 carry-forward obligations.

### Latest independent implementation checkpoint
0087 adds administrator-reviewed immutable room access drafts and frozen-scrim identity/map preview. 0088 adds persistent staff-only pick-ban dry runs over active round maps with explicit turn/deadline/decider inputs. Advanced Activity admin controls added. Both are nonauthoritative and require CI, real policy adoption and team/provider integration. No authorized PG recovery control plane, native Competition adapter, or live acceptance has been completed by these changes.

### Further closeout work
0089/0090 add explicit team pick-ban opt-in, immutable authenticated franchise actions and ordered map lock bound to room reports/verifier; Activity team/admin controls. 3bbab22 passed 8/8. No actual league rules adopted. 9e secret-free general room events and participant-scoped room-access status; no join credentials issued. 9b advisory execution lock plus 0091 authenticated short-lived offline interruption authorization. 9f normalized independent provider round observation and scrim comparison contract; no native source trust. Real provider adapter/evidence, join transport, live recovery/deactivation, actual policy adoption, official economy/correction promotion and integrated acceptance still open. Latest CI pending.

### Validated head and independent closeout preparation — 2026-11-28

Observed 9dc239a: eight of eight CI workflows completed successfully. The historical table above describes earlier checkpoints; current outstanding gates are:

| Gate | Validated foundation | Outstanding |
|---|---|---|
| 9b | Scoped offline interruption authorization and execution lock | Actual worker quiescence, known-ID live recovery and authorized teardown control/transport |
| 9c | Immutable access drafts and frozen-scrim preview | Adopted versioned access policy, exact match binding and native whitelist/Ready Manager evidence |
| 9d | Team journal, ordered map lock, verifier/room binding and Activity controls | Actual format/turn/timeout/position rules, populated canonical pool, browser and live acceptance |
| 9e | Secret-free general event projection and participant/per-map status | Historical exposure audit/remediation, secure credential transport and revocation, native enforcement |
| 9f | Provider-neutral observation and comparison | Native retrieval/mapping, provenance archive, source authentication and independent acceptance |
| 7/8 | Guarded atomic application, immutable history and correction previews | Authoritative accepted successors and cross-session official replay, approved historical policies, coverage and acceptance |
| 10 | Acceptance matrix and existing sandbox runbook | Actual isolated evidence and blocking failure resolution |

The count-only historical outbox audit query is prepared, not executed; see P0-9 for the isolation/fixture and remediation procedure. No credentials or raw payloads should enter acceptance artifacts. No rule adopted, live provider action, remote migration, deploy or release performed. P1 remains unchanged.

The audit SQL now has an isolated PostgreSQL regression in the existing scrim admission CI workflow; it is not evidence of the real outbox state. Latest implementation CI pending.

9f timing comparison follow-up: prior audit head 0723daf passed 8/8. Exact explicit current-run timing/placement mismatches now block, missing finished-player facts require review; legacy candidate shape retained when fields absent. Proposed normalized fields are not commissioned exporter semantics. Synthetic tests pending CI; native source mapping/authentication and official promotion remain open.

### Client integration transition — 2026-11-29

49ecfd7 passed all eight CI workflows. Exact explicit timing and placement comparison is CI validated; native mapping and authentication remain open. User approved deferring larger reconciliation pagination/materialization until actual populated data warrants it, keeping protective limits and all carry-forward obligations. Begin [client integration A-F](client-integration-roadmap.md); A1 shared authenticated discovery first. Client integration is not a P0 closeout or authorization to enable official promotion, native provider access, queues, production cron, migrations or deployment. Record actual Openplanet compilation/browser/Discord/provider evidence under P0-10. Documentation-only checkpoint; no live acceptance performed.

A1 session-discovery implementation and migrated-schema regression added. Actual client consumption, cross-client status/attribution, browser and live acceptance remain open. 277c2c6 8/8; new CI pending. No provider writes, deployment or policy changes.

A2 checkpoint: A1 87aa124 passed all eight CI workflows. A2 implemented shared match attribution options and device-bound GET /v1/recorder/matches/:id/attribution, scoped to registered identity, league and sandbox season. Existing receipt authorization determines credited roster/staff choices; explicit @uncredited claim lies outside normal recorder franchise-key syntax and can never receive team credit. All choices require user confirmation; preview is not authority; receipt creation re-evaluates affiliation and preserves original retry attribution/credit. Match archive ack now includes creditedFranchiseKey (nullable). No mandatory discovery gate or change to manual submission or scrim scope. Discovery continuation now checks timed affiliation against current request time instead of frozen window. Full-schema regression added; CI pending. Next observe CI, repair if necessary, then A3 owner-only receipt and canonical verification status. Plugin UI selection, pinning and support for @uncredited remain Integration B; no deployment or policy activation.

A3 checkpoint: A2 6a3c537 passed 8/8 CI. A3 implemented shared readOwnedReceiptStatus and authenticated GET /v1/recorder/{matches|scrims}/:id/receipts/:receiptId in production and commissioned isolated sandbox. Exact receipt ownership plus current authenticated identity, league/session/season scope; no other player's raw bytes, identity, staff findings or private object key. Recorded archive metadata/hash/length is not a fresh byte integrity check. Match receipt scope, timing, processing, current/stale verification and aggregate submission progress are separate from official publication; canonical match result service reused for holds, replacements and withdrawn NCP. Scrim review metadata is explicitly recorded/stale/held, never official credit; legacy accepted rows unconfirmed. Regression in migrated schema includes owner rejection, device revocation, match and scrim archive status, pass before publication and canonical result parity. CI pending. Next observe CI and repair, then A4 contract consistency, including sandbox route tests, stale/expiry and ambiguous cases, and client wiring plan. No migration, provider writes, deployment, policy activation or plugin UI changes.

A4 checkpoint: A3 0877213 passed all eight CI workflows. A4 shared recorder data dispatcher now used by production and commissioned sandbox (discovery, selected context, attribution, owner receipt, upload); exact routes, method errors, no-store and sanitized unexpected-failure response. Selected context adds scopeToken (match schedule version or frozen scrim plan), repeated read/generation checks and final device reauthorization; reported/legacy room history retained as evidence, explicit no join/auto-binding. Intake rejects unexpected query parameters, rechecks device after bounded body read and enforces sandbox-weekend season before writing receipts/objects. Full-schema regression exercises shared dispatcher and actual sandbox handler, commissioning gate, operator vs device authorization, wrong method/query, other owner, out-of-season match/scrim upload rejection and explicit uncredited archive/status roundtrip. CI pending; do not mark A fully validated yet. Remaining A limitations: live list not immutable, current match context intentionally broader than discovery; no claimed authority from room facts; upload is not an atomic cross-storage auth transaction; live Openplanet/Discord/provider acceptance pending. Next observe CI and fix failures, then B1 session discovery/selection and selected-context scope UI; B2 attribution and immutable consent compatibility; B3 owner receipt/status, B4 local management and package/acceptance preparation. No migrations, deploy, merge or rule activation.

### IG register and IA validated baseline

User approved Integration G (IG): [living gap, testing and remediation register](integration-gap-register.md), maintained from now alongside IB–IF. IF/P0-10 owns isolated commissioning and integrated execution; IG records unfinished implementation, test unknowns, policy/data/operations dependencies, observations, defects, regression/retest and closure without renumbering original milestones. A4 a0b2880 passed all eight CI workflows; IA fully CI validated, not live commissioned. Initial register seeded from P0 subsystem docs and A contracts; not exhaustive, no live results fabricated. Next IB1 discovery/selection; update IG during every meaningful development turn, including new deferred/unknown items and test evidence. No runtime changes, remote migrations, deployment, provider actions or policy activation.

IB1 checkpoint: IG creation checkpoint 5d010b2 passed 8/8 CI. IB1 implements development recorder 0.0.5 source: new SessionDiscovery.as in existing Capture window, explicit refresh and next-page (10 per page), bounded response/cursor/schema checks, account/device/generation and 60-second list freshness, sandbox-only season, advisory exact native login comparison, explicit selected match/scrim context and scope comparison. No automatic arm, room grant or inferred native identity; stale selected scope requires fresh selection or explicit manual fallback. Existing raw capture/journal and upload consent remain independent. Manual label edits invalidate cached context. Package requires new source; CI pending, actual Openplanet compile/runtime and multiplayer not tested. Engineering choices: manual refresh rather than unattended polling; UTC epoch display pending friendly date formatting and live UI feedback. Next observe CI, repair if needed, then IB2 attribution choices and immutable consent @uncredited compatibility. IG-A-01/02 and IG-REC-01/06/10 updated; no remote deployment, policy or migration.

IB2 checkpoint: IB1 1ce279f passed all eight CI workflows (source package, not runtime compilation). IB2 implements development recorder 0.0.6: per-recording fresh authenticated attribution preview, explicit franchise or @uncredited choice, no automatic default even with a single option, owner/device/account/generation/target pin and 60-second preview freshness, clear choices on target/type changes, retain original capture hint and display changed destination/revision warnings. Scrims have no franchise selection. New consent pins exact existing UUID/bytes/hash/mode/target/owner/origin/claim and optional preview schedule version; historic consent files remain accepted without rewriting or requiring a new preview. Upload revalidates identity around response, and persists server-reported nullable creditedFranchiseKey when present; old acknowledgments remain compatible (unknown credit, not presumed uncredited). Preview is not a credit guarantee, and consent schedule hint is not an atomic server precondition; preserve late evidence/review. Engineering choice: new match consent requires fresh backend options, outage leaves recording local or manual Discord path; no arbitrary typed claim. Actual AngelScript compile, JSON missing/null semantics and in-game UI, old sidecar restart, account switch, Unicode byte/hash roundtrip and lost-ack tests remain IG. CI pending. Next verify CI then IB3 owner receipt/status polling and presentation. No migrations, deploy, policy change or live test.

IB3 checkpoint: IB2 5980a40 passed all eight CI workflows (source package only). IB3 development recorder 0.0.7 implements ReceiptTracking.as and Recordings-window owner receipt status: one explicitly selected archived receipt at a time; exact current linked identity/device/generation, local consent scope and known receipt ID; bounded response validation including archive hash/length, claim/credit and result states. Read-only GET; never reupload on status failure, rewrite consent/ack or infer quorum/credit. Match processing, team progress, verification, canonical publication/NCP/hold/withdrawal and stale scope separately displayed; scrim review never competitive credit. Refresh while window open and not capturing: 30s unresolved, 120s resolved (corrections can follow), 5–300s retry for transient failure, pause on auth/permission/not-found/contract errors; explicit refresh, stop and identity change clear live view. Existing delivery prioritized; one shared delivery lock, no status persistence; older ack without credit can show backend credit in live view. Engineering defaults are not league rules. CI pending; actual AngelScript compiler/JSON semantics, coroutine scheduling/lock contention and in-game status UX remain IG. Next observe CI then IB4 protected local recording management and testing package. No deployment, migrations, rules or live tests.
