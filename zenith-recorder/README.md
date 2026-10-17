# Zenith Recorder — independent implementation

New Openplanet plugin, isolated from `prod-plugin`. **Do not copy, import, or modify legacy MLE/PROD recorder source.** Historical code can be consulted for behavioral requirements only; game API use must be verified against published API/documentation.

## Architecture
- `src/Main.as` controls start/stop and isolated session lifecycle.
- `src/CheckpointSpeed.as` owns speed sampling and checkpoint observations.
- Event capture, persistent append-only round journals, deterministic retries, Nadeo room identity, and upload delivery are separate planned modules.
- Recorder captures observations, not league rule decisions; backend applies roster, Cup finalist and verification rules.
- Never claim a speed is measured at a checkpoint when it is merely interpolated from an earlier sample.

## Evidence contract
An event carries session ID, room identifiers when available, map UID, race/round index, stable player account ID, event time, and event type. Checkpoint events additionally carry ordinal, checkpoint time, speed in km/h or null, sample age (ms), and measurement provenance (`event`, `nearest_sample`, or `unavailable`). DNF, race finish/order, team, round points and cumulative points are preserved as distinct factual fields. Telemetry is optional; missing samples must not fail an otherwise valid capture.

## Delivery and integrity
Raw sessions go to Zenith's Discord evidence dump through authenticated backend intake, with the per-team provenance preserved. Do not use R2. Do not infer which team is credited from untrusted client data. A local durable delivery queue, replay protection, room binding and crash recovery are required before release.

## Status
**Initial isolated plugin scaffold**, not a functional match recorder. Callback and checkpoint API integration, installation, plugin compilation, full requirements verification against the S3 checklist, and live tests are pending. The old plugin is left untouched.

## Capture core progress

The independent `CaptureJournal.as`, `RaceEvents.as` and `CheckpointSpeed.as` modules now define a session-scoped append-only event journal, per-round checkpoints, finishes, respawns and explicit speed provenance. Each session gets a distinct local JSON filename, preventing normal subsequent recordings from overwriting previous sessions.

**Not yet attached to real game hooks:** the modules expose capture-event entry points, but the Openplanet/MLFeed callback wiring is not yet validated or implemented. The checkpoint-speed recorder accepts observed km/h from an authoritative event adapter, rather than manufacturing speeds. It has not been compiled or tested inside Trackmania. Without game hook integration, no gameplay data is captured yet.

Standard rooms are supported as potential evidence sources. Nadeo competition-room API results are optional external evidence, never required for plugin capture. Room provisioning is deferred.
