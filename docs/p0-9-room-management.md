# P0-9 — Room management and pick/ban

P0-8 independent foundation validated at a46a7b6 (all seven workflows); source/policy obligations retained. No live provisioning, secret configuration or production migration authorized.

## Existing baseline and boundaries
Shared room-provisioning package and PG room plans already implement generic Nadeo Club lifecycle, league room naming and check-in orchestration. Prior test Club 144574 generic lifecycle proof does not establish native Competition whitelist, ready manager, active racer/spectator assignment or independent results. D1 holds verifier facts; PG owns coordinator operations; provider is external. Do not mistake a successful HTTP write, coordinator acknowledgment, join link or observed room name for native admission/start/result authority.

## Milestone sequence
- 9a: immutable room assignment lineage, exact session scope, uncertainty, recovery boundaries and recorder context.
- 9b: durable provider execution journal, readback/adoption and teardown, cross-store sync and exact retry after ambiguous writes. No blind create retry or match-by-name adoption.
- 9c: explicit versioned room/access policy and provider adapters. Competition whitelist and Ready Manager require actual test-club evidence; no guessed native endpoint contract.
- 9d: league fixture map selection/pick-ban rules, versioned pool and state machine, frozen maps before provisioning, timeout/deadline and authorization rules; choose format-specific rules explicitly before enabling.
- 9e: scoped participant join delivery, player/staff controls, reconciliation and recovery. No password exposure to general recorder context, logs or public endpoints.
- 9f: authoritative observed provider session/match IDs, independent result retrieval, ordered round placements/participation and reconciliation with recorder; integration acceptance P0-10.

## 9a / 0085
Append-only D1 match/scrim room assignment reports with source identity, generation/revision CAS, exact retry request IDs, explicit state transitions planned -> provisioning -> reported_ready / uncertain -> closed. Uncertain cannot start another create; close requires explicit provider-closed attestation; preserve previously known identifiers. Provider activity ID, internal room ID, server login separate; never derive one from another or store password/join link in the journal. Active provider identity conflicts blocked across sessions. Match reports admin-only via Activity API, pinned to schedule version; scrim coordinator bearer route pinned to immutable frozen plan hash and ordered map UIDs. Stale schedule context fails closed; stale attempt can be closed but not silently reused. Reports carry reported_only, no provider or access authority. No actual provider calls, access grants or native result acceptance. First batch only; CI pending.

Endpoints: GET/POST /api/activity/admin/room-assignments/matches/{id}; POST /v1/internal/scrim-intake/{id}/room-read or room-report. Recorder/verifier integration, admin UI, PG outbox client integration and live provider readback remain upcoming. Match map UIDs are explicit reported intent, not yet authoritative pick-ban output.

9a follow-up: expected match-room reader prefers scoped journal reports, retaining legacy fallback when no report exists. Recorder context includes nonsecret report IDs/plan scope; scrim context remains participant-scoped. Observed-room comparison uses session kind, cached plan identity, stale scope and explicit uncommissioned authority finding (including non-recorder legacy uploads when a report exists). Scrim reconciliation surfaces report context and blocks mismatched observation candidates without awarding credit. Advanced Activity admin can read/submit match assignment reports via JSON. Regression added for reported-only authority and scrim identity. CI pending; no actual provisioning or native proof. Plugin-specific capture field expansion and bot client still outstanding.

## 9b — provider execution recovery, first slice
P0-9a final CI was 6/7; legacy recorder DTO expectation omitted newly exposed nonsecret clubId. Regression updated to retain clubId. Shared Club provisioner now offers a create-identity checkpoint before readback/join/password, plus exact-ID resume without create. Readback validates returned API identity (internal ID when present), join link and configured password are required for ready. No provider-native admission authority asserted. Source and tracked distribution updated; mock regression added. Actual PostgreSQL checkpoint wiring and cross-store synchronization follow. No live provider operations; CI pending.
