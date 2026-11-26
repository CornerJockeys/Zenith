# Verification pipeline boundary

The parser produces `zenith.match-export.v2`; it does not check eligibility or league rules.

The verifier consumes (1) parsed exports, (2) a versioned match-effective rules/roster snapshot and (3) submission receipts. Its output is advisory until full reconciliation and authoritative snapshot resolution are wired.

`reconcileMatchSubmissions(receipts, homeKey, awayKey)` uses one parsed submission from each opposing franchise for normal quorum. All receipts remain individually visible, even if file hashes match. It compares normalized map order, scoring-round participants, points, checkpoints, finishes and final team scores; warmups and spectators are not compared. Missing parsed evidence blocks automatic reconciliation.

`recordMatchVerificationCase(db, ...)` stores one case per match and creates/updates one existing **system** staff inbox item under Administration when blocked or needing review. Clean reruns do not automatically close staff work. The function is **not yet invoked** from an upload handler. Persisting the case and inbox as two operations isn't fully transactional yet, so retrying is required after partial failure. It doesn't contact Discord or publish results.

## Work remaining
- Provision and run migration 0007.
- Save immutable match-effective rule snapshots, including BYOT settings and player eligibility/usage.
- Wire real submission processing and parsed payload availability (not replay binaries in D1).
- Resolve differing map/round scoring semantics across game modes.
- Join the existing staff inbox and optional Discord notifications to review workflow.
- Enforce final result authorization and publication only after independent cross-checks and staff resolution.

## Submission processing and publication (in progress)

Migration 0009 stores derived parsed JSON keyed to an existing Discord-backed receipt, plus one official publication per match. No raw replay blobs are stored in D1, and no R2 is used.

`processStructuredReplaySubmission` parses JSON associated with a previously authenticated and recorded receipt, then saves derived data. This is a backend function only: the Discord upload adapter and recorder HTTP intake are **not** yet connected. Raw `.Replay.Gbx` parsing is not implemented by this JSON decoder.

`evaluateStoredMatchSubmissions` loads receipts and stored parsed records for the coordinator. Unarchived evidence cannot satisfy independent-team reconciliation.

`publishVerifiedMatch` is an **explicit** backend-only publication operation that checks active league admin membership, a passing case at an expected revision, locked configuration version, current parsed evidence, and `matches.status='played'`. It writes a single publication record derived from parsed scoring data and disallows repeated publication. There is not yet an authorized Activity endpoint, a staff approval interface, result-card generation, or standings projection. Do not enable autonomous publication yet.

Schema migrations, load tests, local execution, and live Discord submission tests remain pending.

## BYOT Cup match settings

The current BYOT preset expects **five maps** played in **Cup** mode, rather than a selectable TMWT room mode. League Admin configuration exposes these independently: `match.format.map_count=5`, `match.format.mode=Cup`, `match.cup.finalist_threshold=120`, `match.cup.points_distribution=10,6,4,3`, `match.cup.finish_timeout=20` seconds, and `match.cup.winners_required=1`. The finalist threshold can be changed to 140 or another valid value. **No lap count is configured or enforced** because contemporary tracks may be point-to-point.

These values are included in match configuration snapshots. The verifier currently checks map count and observed room-mode identity; it does **not yet** reconstruct Cup point progression, finalist qualification, winner count, or timeout compliance from raw rounds. Implement and test those validations before claiming full TMWT/Cup verification. Existing snapshots remain immutable when Admin settings change; new matches use fresh configuration.


## P0-5 batch 1 — independent evidence and revision safeguards
P0-4 final spectator checkpoint b8be31e0 passed all five CI workflows; live recorder acceptance pending. P0-5 covers automated verification and controlled publication; parser enrichment remains a separate later milestone. The following supersedes earlier historical descriptions of the intake adapters/case persistence.

Reconciliation v2 requires archived and parsed evidence, provenance version 1, an authenticated distinct TMID for each opposing credited franchise, and at least one valid receipt per side. Identical hashes are not proof of independence. Late, uncredited and legacy provenance are informational by themselves; late receipts may satisfy quorum. Pending receipts do not escalate solely while awaiting quorum. Conflicting comparable credited evidence blocks; conflicting comparable uncredited evidence triggers review; malformed uncredited evidence is retained but does not veto clean evidence by itself. Compare map order, scoring-round player identities, team, finish/DNF, recorded finish time, round/cumulative points, checkpoints, respawns and podium scores/points. Do not require identical estimated checkpoint speed, which is observation-dependent. Preserve every receipt. No parser overhaul or warmup classification changes.

Stored evaluation checks actual raw SHA-256, canonical receipt key, byte length and metadata, then verifies canonical derived pointer and content hash. Legacy inline JSON/Discord dump alone cannot establish verified quorum. Missing/corrupt evidence remains visible; transient storage exceptions retry. Limit a single evaluation to 50 receipts (a 51st blocks evaluation rather than silently ignoring evidence). This is a provisional resource bound pending Worker performance measurements. Match receipt/parsed data, locked snapshots, completion and schedule/status changes advance verification_input_revision through migration 0029. Persisted case and inbox writes are atomic and guarded by current input revision and previous case revision. History stores each new case revision; unchanged reevaluation does not create another. A waiting case can exist after one team, without an inbox item just for missing quorum. Serious findings create/reuse a staff inbox item. Clean reruns do not automatically close existing staff work. Manual intake and recovery persist waiting/blocked cases, including parser failures; legacy recorder journal currently remains incompatible with the structured parser and is preserved for review. Cases are not official results.

Existing explicit normal publication now checks fresh input revision, case revision and selects the exact independently credited source from fresh verification rather than trusting a claimed team. Database insert is guarded against changed inputs. Existing played-status requirement and staff-inbox gate are retained pending normal automatic publication/state transition and staff resolution work. No Admin Push or automatic publication yet. No production or sandbox deployment. Apply migration 0029 only during the next approved test migration run.

Regression includes strict provenance, late advisories, same actor, result disagreements, speed variance, and actual migrated SQLite + mocked R2 cases with stale revision rejection and raw corruption. Live Cloudflare cost/runtime testing pending. Next batches: resolve and lock match-effective snapshot using authoritative rules/eligibility/usage; completion and timing/attempt history; explicit Admin Push preview and commit; atomic publication/played transition, verified automatic gate, case resolution and Activity visibility, and post-publication conflict handling. Parser enrichment is a separate milestone; never publish a journal before it is interpretable and verifiable.
