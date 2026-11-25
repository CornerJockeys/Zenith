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

**Source reviewed:** `CornerJockeys/MLETM/docs/S3-PLUGIN-TODO.md` (planning backlog), plus MLETM `ops-plugin/` module structure. Requirements here are independently restated; none of the legacy implementation is copied. Full Openplanet API support and modern Cup finalist-specific callbacks remain unverified.

Never set a definitive `finishPosition` from points awarded. If an authoritative placement event is unavailable, retain actual finish times and tie state, with missing-evidence warnings.

## BYOT scope from MLETM S3 planning backlog

- Official match context includes team, scheduled match, current map, account authentication, recorder readiness and submission state; no league division is required for BYOT.
- Only **official/scoring** rounds contribute to results. Preserve every raw round including warmups and ambiguous lobby activity in evidence; classification is backend-owned and never destructive.
- Dynamic participating racers and substitutions; spectators/casters do not satisfy recorder readiness. PC recorder instances must be able to observe a mixed PC/console lobby without requiring Openplanet on every console.
- Lifecycle states: unbound, match bound, armed, capturing, captured, ready to submit, uploading, acknowledged, retry pending, failed.
- Explicit player confirmation **Submit? Yes / No** after capture, with local durable retention when declined or when network delivery fails. Manual upload remains available.
- Validate league registration, linked account, roster and permitted match participation through backend, not local trust in visible team tags or Discord claims.
- Checkpoint speed and checkpoint timing are first-class metrics; objective respawns and speed loss are preferred over inferred crash classification.
- Keep practice tracking, ghosts, replay coaching, companion identity features, broadcast overlays, and other event types outside this BYOT recorder milestone.

## Competition room dependency

- **Defer automatic room provisioning**. User reports Trackmania in-game rooms do not expose official Nadeo competition scoring in the same way as Competition Tool matches. Official competition matches are presently managed via [Trackmania Competition Tool](https://www.trackmania.com/competition); see documentation for rounds, matches and script settings.
- Recorder works in a manually prepared room. It records observed server/login/activity identifiers and validates against backend-provided expected identifiers **when available**, without treating absence as proof of mismatch.
- Avoid an unsupported assumption that the plugin can create a competition-backed room, change competition settings, or query Nadeo results. This is a separate research task.


## S1 local recording durability (required)

- Save incrementally to persistent local storage after every completed round; recover interrupted sessions on restart and label incomplete evidence explicitly.
- Preserve finalized original bytes and a permanent per-upload UUID across restarts, updates, retries and manual re-upload. Never overwrite a finalized recording.
- Pending, declined, failed and unconfirmed uploads never expire automatically. A server acknowledgment must confirm the durable R2 object and receipt, independently of parsing success.
- Confirmed recordings default to 30 days of local retention from acknowledgment. User settings: 7, 14, 30, 90 days or indefinitely. Protected recordings are exempt from cleanup.
- Provide local recording manager with upload state, manual retry, export, re-upload and protect controls. Re-upload reuses the original UUID; different recordings retain independent identities.
- Use safe journal/checkpoint writes and warn visibly about disk errors or insufficient space. Never report a recording as saved if disk persistence failed.
- Test crash/restart, network outage, lost acknowledgment, backend loss and successful retention cleanup. These are requirements, not a claim of implemented plugin functionality.
