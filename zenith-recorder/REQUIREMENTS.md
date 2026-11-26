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
- Validate league registration and linked account through backend; use roster and permitted match participation for context and independent provenance, never as an intake prerequisite. Registered players may submit regardless of role, roster or platform. Do not trust local team tags or Discord claims.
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


## Approved persistent device authorization — 2026-11-25

Pair once per recorder installation via My Zenith in Discord. The player approves a five-minute code shown in their own Openplanet account window; the public code is selectable and has a Copy Code button. Require fresh Discord verification on approval, resolve registered player identity server-side, keep the private pairing secret separate from the public code, and consume approved pairing exactly once. No staff or roster requirement. Do not transfer Discord OAuth tokens or service/signing secrets to Openplanet.

Default to persistent authorization across Trackmania launches. Each installation receives an independent high-entropy device credential; the backend stores only its hash, owner TMID/Discord/account identity, creation/last-used timestamps and revocation state. The device credential is valid until revoked or the identity binding changes; issue one-hour upload-only access capabilities, held in memory. Renew automatically on startup and before expiry, checking current device and player binding. Remote revocation must invalidate existing device-bound access tokens, not only future renewals. Expose Linked Devices in My Zenith with per-device revocation and a local Disconnect action. Keep recording files separate from credentials; revocation does not delete evidence. Preserve authorization during transient network failure, with bounded retry/backoff; only definitive invalid/revoked credential requires re-pairing. Never include credentials in logs, recording data, exports, URLs, or user-visible settings. Verify what secure storage Openplanet actually supports; if only a local plugin data file is possible, disclose that limitation and do not describe it as encrypted or OS-backed storage. Namespace credentials by approved HTTPS environment; never send a production credential to sandbox or an arbitrary configured host.

### Implementation checkpoint (2026-11-25)

Draft PR #25, branch feature/p0-1-r2-recording-intake; last implementation commit 5fd2446e856582c238b7f2dc81ba5815806b2d18. Five existing CI workflows completed successfully on that commit. This is not proof of actual device flow, Openplanet compilation or sandbox readiness.

Written: migrations 0018 (pairings) and 0019 (devices), fresh Activity-authenticated approval, one-time redemption, atomic registration/consumption, device-bound capability checks, renew/revoke service and routes, My Zenith code approval, experimental Openplanet account window/polling/copy/cancel. Pairing.as currently retains access token only and ignores returned persistent credential; baseUrl is empty, so no live traffic. Local Disconnect currently only clears in-memory state. No release or deployment.

Next deliverable: complete persistent authentication as one tested milestone. Inspect actual Openplanet HTTP, clipboard, JSON and storage APIs and validate compilation/in-game; implement local credential save/load, startup renewal, pre-expiry refresh, bounded retry, explicit reconnect and actual revocation with failure handling. Add authenticated owner-only Linked Devices list/revoke, avoid disclosing hashes/secrets, and make local disconnect accurately report whether remote revocation succeeded. Verify signed-token revocation, identity changes, expiry, wrong credentials, two simultaneous redemptions, lost redemption response and local storage failure. Evaluate direct Activity recorder/session route (device-less credential), generic capability renewal/issuer bypasses, enforce intended device-bound recorder policy without breaking legitimate manual submission, and use rate limits on public create/redeem/renew (current outstanding-challenge cap alone is insufficient). Handle response loss without orphaning device registrations or forcing repeated pairing where avoidable. Sandbox auth remains locked; commission explicit isolated routes/credentials first, never copy production secrets.

Then complete durable capture/delivery as a milestone: inspect actual recording and capture callbacks, implement journal writes and restart recovery, finalized original bytes and stable UUID, user Submit confirmation, authenticated delivery queue, verify server receipt/hash/byte-length acknowledgement before local retention starts, network/ack-loss retries, manual export/reupload and recording manager. Keep capture and authentication independent; failed auth must not destroy recordings. Test mixed PC/console and observed room identifiers in the approved test room before production.


## P0-4 batch 1 — experimental live observation adapter
P0-3 final CI passed at 4ea1c18fb409a860bdda9482ef9753ccfea63b83. P0-4 begins by connecting capture to real game observation APIs without replacing the parser or result verifier. Version 0.0.2 is development-only, with the existing fixed sandbox upload endpoint. No production release, merge, migration or deployment.

The adapter provisionally uses the documented MLFeedRaceData V4 read-only API and MLHook dependency. These are external dependencies for this development build, not copied MLE recorder code. See https://github.com/XertroV/tm-mlfeed-race-data (README and exported V4 data contract), https://github.com/Phlarx/tm-checkpoint-counter (native playground/map/UI sequence usage). Current native SDK bindings and actual competition-mode behavior require in-game validation. The dependencies are mandatory for this experimental package; reassess dependency policy before release.

Capture starts only when the experimental setting is enabled and the operator explicitly arms a named online-room session. Record observed server login, optional manually entered expected server login and comparison result. The expected value is not authenticated backend binding. A mismatch is raw evidence, not a publication decision. Stop on server change, disabled capture, operator stop, adapter exception or at least five seconds without accessible room/playground. Map changes and observation gaps interrupt active rounds; UI Playing, EndRound and Podium are observed boundaries, not authoritative server events. A stop during a round no longer emits a completed round. A short loading gap can divide a round into partial observations; a long loading gap can require re-arming. All raw observations stay intact. Session finalization means the local file was closed, not that the match was completed.

Poll the multiplayer feed approximately every 100ms. Emit changes and boundary snapshots with account/login identity, displayed name, team, local-player flag, spawn state/index, start time, waypoint history, respawn counter/latest respawn, round and total points, and candidate finish signal. Unknown account IDs use explicitly labelled login fallback, not name matching. Missing players are recorded as absent from the feed, not DNF or verified disconnect. Remote/console observations are expected to be possible via the feed but are untested. A local script-API speed sample can be collected when a waypoint observation changes; its units, age and exact crossing speed remain unverified, so speedKph stays null. Preserve unknown finish position and warmup status; no inference from points, nonfinish rates or current UI. No authoritative team score, exact finish placement, countdown, spectator roster or Competition Tool warmup support yet.

Journal adds periodic checkpoint writes, retry of failed writes/finalization, full event readback comparison and explicit interrupted-round flush. Existing cumulative snapshot design may grow rapidly; long-session size/performance and 5 MiB intake limit need dedicated validation. No automatic cleanup or alteration of original evidence. The backend regression test now archives a representative journal including non-ASCII identity, partial observations, unknown speed and interrupted rounds byte-for-byte, with outage/retry/revocation. This test is synthetic; it does not compile AngelScript or establish actual capture correctness.

Next P0-4 batch: validate actual Openplanet compilation and API bindings (including pre-existing pairing/delivery code); improve capture of authoritative Competition Tool lifecycle, spectators, team scores, finish/DNF and contextual warmup signals; verify checkpoint speed units, timing and per-player availability; implement backend-provided expected room context and evaluate evidence size, snapshot/restart durability and feed freshness. Acceptance in approved two-player School Campaign test room, with explicit consent and matching archive bytes. Parser enrichment remains deferred; do not treat the raw observational journal as an official verified match export.


## P0-4 batch 2 — finish durability (explicit user requirement)
Never wait for map rollover or round completion to preserve a player's finish. Capture current-run evidence immediately when observed, independently for each player, even if they then leave. Do not use BestTime (map-session best) as the finish time. On the provisional V4 feed, require positive final waypoint time, reported checkpoint count equal to CPsToFinish, a current CpTimes entry at that ordinal (index 0 is the start), and equality with LastCpTime. Preserve identity, map, observed round, race start/spawn identity, terminal time, split history, respawns and score observations. Finish position remains unknown; a terminal-waypoint observation is not a certified result. If the attempt was not observed in the current round, label round association uncertain. Deduplicate by map visit, stable available login/account identity, attempt and terminal time; never deduplicate different racers with equal times. Later scores for the same observed attempt are append-only records referring to the original finish evidence sequence. Disappearance records can reference prior finish evidence; no deletion or inference of DNF. Poll interval is provisionally 25 ms (actual cadence depends on game frames and feed latency). Synchronous local checkpoint after every finish and score update, and on disappearance; failed writes retain evidence in memory and use existing periodic retry. This is application-level readback durability, not proof against sudden power loss. A player disappearing before any finish signal arrives remains a capture limitation. Do not claim a server-side finish callback has been implemented.

The optional MLFeed Teams MM context now preserves observed warmup flag, round counters, clan scores, finish order, and reported finish update timestamp as unvalidated supplemental data. It does not determine official scoring, position or DNF, and must not suppress finish capture if unavailable. Reference: https://github.com/XertroV/tm-mlfeed-race-data README, V4 race data and Teams MM API contracts. Actual Competition Tool behavior, multilap waypoint counting, feed timing and freshness remain unverified.

Acceptance: use the approved two-player School Campaign online room. Player A finishes, leaves immediately while player B is still racing. Before B finishes, inspect the newest valid local journal: A's exact current-run time and identity must already exist. B finishes; stop and upload the recording with explicit consent. Verify both times remain even without map rollover, no duplicate finish from repeated observations, later score events do not overwrite time, and a slower run does not inherit an earlier best time. Repeat with warmup, same-map restart, multi-lap track where supported, tied times, disconnect before finish, late recorder join, and failed disk write followed by recovery. Verify local archive bytes and hash after upload. The synthetic backend archive regression exercises two separate finish observations, early departure, score update, interrupted round, retry and byte equality; it does not exercise actual AngelScript runtime or prove finish detection. No production changes.
