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
