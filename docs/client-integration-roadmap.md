# Zenith client integration roadmap

User-approved direction following the read-only audit at 49ecfd7 (all eight CI workflows passed). This is an implementation sequence within existing P0/P1 IDs, not new league rules. Backend foundation is sufficiently advanced to integrate clients; P0 is not complete or commissioned. See [master roadmap](RESTRUCTURE.md), [protocol](plugin-protocol.md), [acceptance gates](p0-10-acceptance-gates.md).

## Audit inventory

| Surface | Existing foundation | Integration gap |
|---|---|---|
| Zenith Recorder | eight source modules: persistent device auth, experimental gameplay capture, room context, local journal/recovery, consent and authenticated upload | discovery/recognition, attribution, readiness and receipt/status UI, local protection/export/retention, Openplanet compilation and multiplayer validation |
| PROD | independent broadcast overlay, ranking, banners, records, themes, operator layout and legacy recorder code; inactive production profile | canonical fixture/maps/lineup/result and correction-aware reads; no second official recorder |
| COM | early community/career workspace | defer to P1-3 |
| Worker Discord | /interactions, player/team/schedule/replay/match/quarantine, bilateral NCP, check-in and missing-submission notifications | discovery, status parity, pick-ban, room readiness, NCP withdrawal and verification result notices |
| Standalone OPS | registration, staff prefix/role/ticket tooling and room planning foundations | clarify deployment/command ownership, avoid competing command registration or duplicated domain rules |
| Standalone scrim bot | PostgreSQL queue/check-in, identity, activation, room journal, recording/report sync, disabled configuration | enabled only after policy/commissioning; player session/room/recording/status UX |
| Activity | My Zenith, devices, applications/registration, teams/matches, match-day, pick-ban, eligibility, inbox/admin, verification/correction/economy controls | lifecycle parity, proper forms/selectors, standings/statistics dashboards, room status and browser acceptance |

Audit sources: zenith-recorder/src and REQUIREMENTS.md; prod-plugin and com-plugin READMEs/source inventory; backend/api/src/entry.js, discord-interactions.js, activity-http.js, recorder-context-http.js, recorder-intake-http.js, match-submission-access/status/notices.js; bot/Zenith/{ops,scrim}/src and READMEs; activity/src controllers and scripts/register-beta-commands.mjs. Static inspection and CI only, not proof of live behavior.

## Implementation sequence

| Batch | Existing milestone | Deliverable / exit |
|---|---|---|
| A | P0-4/5/9 | A1 session discovery, A2 attribution, A3 receipt/status, A4 contract parity; authorization, scope, stale/ambiguity/coverage tests; document actual routes |
| B | P0-4/5 | recorder discovery/selection/recognition, readiness, pinned context, receipt status, local management and safe fallback; no guessed native fields |
| C | P0-3/5/8/9 | Discord match discovery/status, pick-ban, notifications, room status, correction workflows; use shared domain services, existing outbox/idempotency, no duplicate bot logic |
| D | P0-7/9 | scrim queue/check-in/room/recording lifecycle, plugin discovery and player history; eligibility/salary read distinction; provider and official credit remain gated |
| E | P0-6/7/8/9 | Activity match/scrim parity, standings/statistics, player/team dashboards, guided admin controls and browser acceptance |
| F | P0-10 | isolated integrated commissioning, actual Openplanet compile and multiplayer, provider authorization/readback, Discord/Activity acceptance, rules and operational gates |
| G | All P0/integration carry-forward | [Living gap, testing and remediation register](integration-gap-register.md); maintain throughout B–F, triage missing implementation/policy/data/test items, record reproducible findings, fix and retest; not a duplicate commissioning environment |

Proposed command names are not final: extend /match status, consider /match upcoming, /match pickban, /match room, /replay status, /scrim status, /eligibility, /remind. Prefer existing commands and authoritative DTOs over duplicates. Audit actual deployment configuration before registering commands. Preserve earlier decisions, including direct match scheduling without availability dependency and manual evidence submission. Older beta scope deferred scrims/transactions/etc.; integration development does not commission them or change approved policy.

## Target flow

Scheduled fixture -> confirmed maps/lineup where configured -> prepared room -> recorder context and explicit capture -> local durable evidence and consent -> private R2 + D1 receipt -> independent opposing-team reconciliation and provider evidence as applicable -> authorized verification/publication -> canonical standings/statistics and correction-aware clients. Raw warmups and duplicates are retained; never treat matching hashes as independent. Missing room identity must not destroy or prevent local capture. Device readiness, racer eligibility, room access, archive acknowledgement and official result are different states.

## Deferred / dependencies

User deferred larger reconciliation pagination/materialization until real data is populated. Existing 8-receipt, 500-session, 1000-seed, 200-policy and size limits stay fail closed; no silent partial acceptance. Keep P0-7/8 authoritative successor/replay and historical policy obligations; P0-9 native whitelist/Ready Manager, actual provider evidence retrieval/mapping/authentication, secure credential transport, teardown/recovery and historical outbox audit remain open. CI-validated SQL audit is not actual exposure review. Full-length recording size and native capture behavior require live acceptance. PROD/P1-4 and COM/P1-3 expansions, advanced analytics P1-1, Data Hub and other preserved P1 scope follow core client integration. Tracked OPS node_modules cleanup separate from feature changes. No production deployment or policy activation.

## Current checkpoint

A1–A4 CI validated (a0b2880, 8/8); IG creation validated (5d010b2, 8/8). IB1 source implemented, CI pending. Next verify IB1 CI, then IB2 attribution/consent. IG maintained in parallel. See latest checkpoint below and master roadmap for observed code/CI state. Update this section and relevant subsystem docs every development turn; record changed overall path, concrete next step, blockers, implementation/validation/commissioning distinction.

### A1 implementation checkpoint

A1 first implementation: shared discoverPlayerSessions read plus device-bound GET /v1/recorder/sessions in production and commissioned sandbox routers. Active registered identity; current active-season franchise affiliation (roster or actual GM/AGM/captain) for scheduled/played fixtures from 24h prior to seven days ahead; exact registered participants for collecting or recently closed scrims (24h). Ten rows/page with deterministic time/type/ID order and explicit continuation; five-minute cursor pinned to actor, league, environment, as-of and observed verification generation; each page re-evaluates scope and checks repeated reads. Cursor is not authority, live listing is not a globally immutable snapshot. Only current reported room summary; stale/uncertain identities suppressed, legacy/manual lookup retained, no automatic binding or join grant. No changes to manual intake, credit, queue or provider authority. Regression added to full-schema suite; CI pending. Next: observe CI and repair if needed, then A2 attribution options.

### A2 checkpoint

A1 87aa124 passed all eight CI workflows. A2 implemented shared match attribution options and device-bound GET /v1/recorder/matches/:id/attribution, scoped to registered identity, league and sandbox season. Existing receipt authorization determines credited roster/staff choices; explicit @uncredited claim lies outside normal recorder franchise-key syntax and can never receive team credit. All choices require user confirmation; preview is not authority; receipt creation re-evaluates affiliation and preserves original retry attribution/credit. Match archive ack now includes creditedFranchiseKey (nullable). No mandatory discovery gate or change to manual submission or scrim scope. Discovery continuation now checks timed affiliation against current request time instead of frozen window. Full-schema regression added; CI pending. Next observe CI, repair if necessary, then A3 owner-only receipt and canonical verification status. Plugin UI selection, pinning and support for @uncredited remain Integration B; no deployment or policy activation.

### A3 checkpoint

A2 6a3c537 passed 8/8 CI. A3 implemented shared readOwnedReceiptStatus and authenticated GET /v1/recorder/{matches|scrims}/:id/receipts/:receiptId in production and commissioned isolated sandbox. Exact receipt ownership plus current authenticated identity, league/session/season scope; no other player's raw bytes, identity, staff findings or private object key. Recorded archive metadata/hash/length is not a fresh byte integrity check. Match receipt scope, timing, processing, current/stale verification and aggregate submission progress are separate from official publication; canonical match result service reused for holds, replacements and withdrawn NCP. Scrim review metadata is explicitly recorded/stale/held, never official credit; legacy accepted rows unconfirmed. Regression in migrated schema includes owner rejection, device revocation, match and scrim archive status, pass before publication and canonical result parity. CI pending. Next observe CI and repair, then A4 contract consistency, including sandbox route tests, stale/expiry and ambiguous cases, and client wiring plan. No migration, provider writes, deployment, policy activation or plugin UI changes.

### A4 checkpoint / Integration B handoff

A3 0877213 passed all eight CI workflows. A4 shared recorder data dispatcher now used by production and commissioned sandbox (discovery, selected context, attribution, owner receipt, upload); exact routes, method errors, no-store and sanitized unexpected-failure response. Selected context adds scopeToken (match schedule version or frozen scrim plan), repeated read/generation checks and final device reauthorization; reported/legacy room history retained as evidence, explicit no join/auto-binding. Intake rejects unexpected query parameters, rechecks device after bounded body read and enforces sandbox-weekend season before writing receipts/objects. Full-schema regression exercises shared dispatcher and actual sandbox handler, commissioning gate, operator vs device authorization, wrong method/query, other owner, out-of-season match/scrim upload rejection and explicit uncredited archive/status roundtrip. CI pending; do not mark A fully validated yet. Remaining A limitations: live list not immutable, current match context intentionally broader than discovery; no claimed authority from room facts; upload is not an atomic cross-storage auth transaction; live Openplanet/Discord/provider acceptance pending. Next observe CI and fix failures, then B1 session discovery/selection and selected-context scope UI; B2 attribution and immutable consent compatibility; B3 owner receipt/status, B4 local management and package/acceptance preparation. No migrations, deploy, merge or rule activation.

### IG checkpoint

User approved Integration G (IG): [living gap, testing and remediation register](integration-gap-register.md), maintained from now alongside IB–IF. IF/P0-10 owns isolated commissioning and integrated execution; IG records unfinished implementation, test unknowns, policy/data/operations dependencies, observations, defects, regression/retest and closure without renumbering original milestones. A4 a0b2880 passed all eight CI workflows; IA fully CI validated, not live commissioned. Initial register seeded from P0 subsystem docs and A contracts; not exhaustive, no live results fabricated. Next IB1 discovery/selection; update IG during every meaningful development turn, including new deferred/unknown items and test evidence. No runtime changes, remote migrations, deployment, provider actions or policy activation.

### IB1 checkpoint

IG creation checkpoint 5d010b2 passed 8/8 CI. IB1 implements development recorder 0.0.5 source: new SessionDiscovery.as in existing Capture window, explicit refresh and next-page (10 per page), bounded response/cursor/schema checks, account/device/generation and 60-second list freshness, sandbox-only season, advisory exact native login comparison, explicit selected match/scrim context and scope comparison. No automatic arm, room grant or inferred native identity; stale selected scope requires fresh selection or explicit manual fallback. Existing raw capture/journal and upload consent remain independent. Manual label edits invalidate cached context. Package requires new source; CI pending, actual Openplanet compile/runtime and multiplayer not tested. Engineering choices: manual refresh rather than unattended polling; UTC epoch display pending friendly date formatting and live UI feedback. Next observe CI, repair if needed, then IB2 attribution choices and immutable consent @uncredited compatibility. IG-A-01/02 and IG-REC-01/06/10 updated; no remote deployment, policy or migration.
