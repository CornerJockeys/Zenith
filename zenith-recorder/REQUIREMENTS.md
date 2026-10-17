# Recorder capability inventory

Independent requirements identified from the Zenith project and existing recorder *documentation*; not copied implementation.

| Domain | Captured evidence |
| --- | --- |
| Identity | Nadeo account ID, login, displayed name, team number and team-change flag |
| Round timeline | countdown, round start, checkpoints, respawns, finish, DNF, disappearance, round end |
| Checkpoints | per-player ordinal, crossing time, **speed km/h**, provenance and sample freshness |
| Results | verified finish position/time, team affiliation at start, awarded and cumulative points |
| Integrity | missing participants, partial rounds, client disconnects, capture start/restart, dedupe key |
| Room | expected room/activity ID from backend and observed server login/internal ID when exposed |
| Warmups | preserve raw observations, send contextual warmup signals to backend, never delete evidence |
| Telemetry | optional position/speed samples and availability flags, no inferred crashes |
| Durability | append-only evidence, restart recovery, immutable final results, delivery queue, retry/ack |
| Security | authenticated server identity, credited submitting team, replay-resistant receipts |
| Pipeline | normalized adapter to Zenith parser/verifier, no local publication decisions |

**Unverified:** Original S3 checklist scope from TM League Setup; full Openplanet API support for each signal; modern Cup finalist-specific callbacks. Additional requirements must be reconciled before declaring feature completeness.

Never set a definitive `finishPosition` from points awarded. If an authoritative placement event is unavailable, retain actual finish times and tie state, with missing-evidence warnings.
