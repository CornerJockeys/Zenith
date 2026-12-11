# Zenith — authoritative delivery roadmap

Operator-approved direction, 2026-12-11 Central. This document governs delivery sequence and scope. Existing P0/P1, IA–IF, IG and historical milestone IDs remain valid technical references; do not renumber them. Historical basic testing milestone 1 (11/11 accepted) is a completed prerequisite; historical integration milestone 2 corresponds to current delivery milestone 1. These three delivery milestones use a distinct numbering namespace. Supersedes contradictory historical sequencing, not technical/safety requirements.

## Prerequisite — basic testing
Accepted 11/11 at historical checkpoint e15c144. Isolated infrastructure, scoped testing Discord ingress and initial recorder registration/pair/validate accepted. Not proof of ordinary command acceptance, complete scrim processing or production readiness. Canonical identity snapshot later reconciled: 13 production matches, 17 test identities including four synthetic, next TM14; TM2 credential renewal still open.

## Delivery milestone 1 — scrim-ready Zenith (PR #25)
Draft PR #25, feature/p0-1-r2-recording-intake. Last observed code checkpoint 5c5b54dfac5370c96ac914dc6377e4c593bb6506: all eight CI workflows passed. Current implementation scope is items 1–4 only. Finish these before auditing 5–7. Pre-restructure components are reuse candidates, not presumed complete or compatible.

### Phase A — player and recorder foundation
1. **Player admissions — nearly complete.** External rules bot grants Member; one seasonal Activity registration; all active authorized staff review, approve/decline/request changes. Finish dedicated private staff notice dispatch, audience/permissions, generic content/no underage alerts, durable deduplication/retry/uncertain delivery handling, no fallback. Test fresh Member gate, authorized/non-authorized review, concurrent/stale decisions, privacy and receipt. Done: accepted live isolated workflow without unauthorized registrations or disclosure.
2. **Registration and canonical TMIDs — nearly complete.** Approval allocates/preserves permanent TMID and activates selected season only. Matching identity refresh only, no legacy allocation bypass. Test new/existing/mismatched/banned identities, duplicates, multi-season/withdrawal, Registered role reconciliation including failure/race handling; preserve externally managed Member. Signed-player transitions deferred to transactions. Done: authoritative registration and identity records and applicable roles agree, correct isolated behavior verified.
3. **Ordinary Discord recorder pairing — partial.** Reuse existing pairing domain service and scoped testing evidence; ordinary Worker handler presently supports validate only. Add ordinary pairing command/manifest with self-only actor, expiry, unauthorized rejection, correct canonical TMID, device revocation and credential privacy. Done: player pairs own recorder through ordinary workflow without manual database intervention; isolated acceptance.
4. **Recorder validation — partial.** Ordinary validate source exists; testing command previously accepted. Verify compatible paired device, fresh local account observation, unknown/mismatch/stale/revoked cases, canonical TM2 renewal after identity sync. Done: actual ordinary command and plugin distinguish valid/invalid/unknown without claiming code attestation.

### Phase B — scrim pipeline (locked until 1–4 accepted)
5. **Scrim operations — partial, audit required.** Audit existing queue, participant authorization, coordinator/host, room identity, start/close, recording and submission path. Manual authorized rooms sufficient; reuse compatible infrastructure, fix missing connections. Done: real recognized scrim lifecycle and correctly associated evidence.
6. **Replay parser — partial, scoring unresolved.** Existing closed-session intake archives and parses JSON to derived storage; recorder journal output explicitly observational, not authoritative scoring. Inspect representative actual recorder data, audit compatibility; establish reliable maps/players/rounds/times/scoring/results, warmups and interruptions. Preserve all original evidence including warmups, exclude non-scoring rounds from stats. Done: parsed real scrim matches independently observed gameplay; no invented source authority.
7. **Replay validator — partial, authoritative acceptance unresolved.** Existing reconciliation hashes/reparses and compares structured evidence; observation-only skipped, reviewed candidate not verified, acceptance/credit blocked. Audit reusable integrity, room/participant/plan/provenance checks and define correct scrim submission/quorum rules; do not silently port official match quorum. Preserve distinct submissions even identical hashes; identical bytes do not prove independence. Handle missing/invalid/conflicting/duplicate evidence, revision changes, and prevent double counting. Done: justified accepted isolated result and appropriate rejection/review of insufficient evidence; do not remove safeguards to force a pass.

### Phase C — output and acceptance
8. **Match/scrim result messages — pending.** Minimal ordinary bot messages/embeds consuming accepted backend results; display participants, scores and relevant stats, distinguish pending from accepted. No independent scoring or graphical assets/renderer work. Done: accurate readable output after processing; audit existing message hooks before building.
9. **Four-player 2v2 end-to-end scrim — mandatory merge gate.** Actual isolated/no-credit four-player scrim with correct identities, ordinary pairing/validation, authorized manual room, genuine rounds and evidence provenance, upload, parser reconciliation to gameplay, validator and persisted/retrievable results/stats, readable message, repeat/idempotency and failure-path tests, proof of production isolation. Record exact versions and actual evidence. Green CI necessary, never sufficient. Operator acceptance required before merge. No production scoring/credit activation inferred.
10. **Official Openplanet plugin — submitted awaiting approval (operator report).** Track external review, address required reviewer feedback, verify approved build compatibility. Parallel external dependency; approval is not functional acceptance and no additional merge condition inferred.

Milestone 1 done only when mandatory functionality implemented, CI green, isolated real scrim gate satisfied and operator accepts. PR #25 stays draft/unmerged until then. No automatic provisioning, transaction-driven team roles, full renderer, official match publication, Elo/salary/eligibility award activation or unrelated features in this milestone.

## Delivery milestone 2 — transactions (after accepted PR #25 merge)
Objective: authoritative season-scoped player movement and roster management on stable canonical identities. Planned sequence, detailed policies/technical design to be agreed when milestone starts:
2.1 Audit existing roster/transaction/permission infrastructure, verify applicable rules and feasibility.
2.2 Signing eligible registered free agents to franchise rosters.
2.3 Release from roster, restore appropriate registration/FA status where eligible.
2.4 Trades between franchises with appropriate authorization and validation.
2.5 Enforce agreed roster limits, salary caps, eligibility and transaction permissions; determine applicable waivers/free-agent and approval rules, do not invent them now.
2.6 Reconcile Registered/team Discord roles from committed transactions; Member independent. Retry/reconcile external side effects without treating them as authoritative.
2.7 Auditable transaction history/attribution, season/identity preservation; atomic roster changes, no partial or conflicting moves.
2.8 Integrated acceptance: valid and invalid/concurrent signing, release/trade, permissions, persistence, role and Activity consistency, recovery from failures, isolation.
Done: authorized personnel perform valid transactions, invalid ones blocked, backend and relevant clients consistent, actual acceptance recorded. No TMID changes or conflation of season registration and roster membership. Exact transaction rules, approvals, salary/waiver constraints and UI details are future design decisions, not preapproved implementation.

## Delivery milestone 3 — reusable card generator (after transaction acceptance)
Objective: independent shared renderer consuming validated backend data, not an authority for stats/scoring or verifier gate.
3.1 Audit older renderers/assets for reuse and current compatibility.
3.2 Establish visual identity, templates, typography, colors and approved assets.
3.3 Shared renderer with structured input contracts, missing-data handling and reusable templates.
3.4 Initial scrim and match result cards from accepted data.
3.5 Player cards from canonical identity and supported stats.
3.6 Discord and Activity integration consuming shared output rather than bespoke calculations.
3.7 Verify rendering accuracy, correction/revision behavior, missing data and delivery failures; integrated acceptance.
Done: supported initial card types rendered reliably and delivered through agreed clients; backend authoritative. Future team/event/leaderboard/specialized cards are extensibility opportunities, not mandatory scope. Detailed visual design/assets and rendering technology chosen at milestone start.

## Development discipline
Use this roadmap, master index, handoff and IG together. Update affected living docs and exact evidence each turn. Finish current milestone before expanding scope; backlog nice-to-haves. Distinguish source implementation, CI, isolated acceptance and release. No merge, production deployment, remote migration, role write, notification send, command registration or activation without separate explicit authorization. Current next action: dedicated private notice route/dispatch and tests; then staff review permission/role reconciliation completion and acceptance, then ordinary pairing/validation. No new 5–8 implementation before 1–4 acceptance. Latest manual Worker promotion is operator-reported; exact live version/source still unverified.
