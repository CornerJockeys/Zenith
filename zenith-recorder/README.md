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
