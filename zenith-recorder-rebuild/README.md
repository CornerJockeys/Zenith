# Zenith Recorder — separate rebuild

This folder is the complete rebuilt Recorder, separate from the existing `../zenith-recorder/`. It is a testing candidate, not a published plugin. The original plugin, packaging, CI, and backend remain unchanged.

## Install and test

- Use the supplied testing .op package, or build it from this folder with Python 3.11+:
  `python package.py` (Windows: `py -3 package.py`).
- The resulting file is in `dist/ZenithRecorder-Rebuild-testing-0.0.13.op`. Only the manifest and 17 AngelScript files are packaged. It contains a fixed sandbox endpoint and cannot be packaged as production by this script.
- Install the .op using your usual Openplanet local-plugin installation process. **Disable or remove the original Recorder from Openplanet for this test**, retaining its source and recordings. Do not run both copies: their menu names and recording behavior overlap.
- Required dependencies: MLHook and MLFeedRaceData. No BRM or NadeoServices dependency was added.
- This build uses fresh local storage names (`recorder-rebuild-device-testing-v1.txt`, `ZenithRecorderRebuild`, `ZenithRecorderRebuildExports`); do not copy credentials or live evidence from the old plugin. Pair it with the sandbox. The manifest retains version 0.0.13 so the existing backend version contract is not silently changed.
- In the plugin, enable the optional HTTP audit. It records route templates, actual HTTP status or timeout/cancellation, and elapsed time; it does not log tokens, full URLs, or raw payloads. Distinguish native compile errors from HTTP and response-contract errors.
- Start with compile/load, manual capture and save, then linked pairing/whitelist, selected/automatic eligible sessions, capture/recovery, consented upload/receipt status, and negative cases.

## Audit the complete source

- `info.toml`: conservative manifest and dependencies.
- `src/Main.as`: callbacks; `GameplayCapture.as`, `RaceEvents.as`, `CheckpointSpeed.as`: game observation.
- `CaptureJournal.as`, `RecordingFolders.as`, `LocalRecordingManager.as`: local evidence and recovery.
- `ZenithApi.as`: all 15 fixed Zenith HTTP endpoints and JSON response decoding; `HttpAudit.as`: sanitized request outcomes.
- `Pairing.as`, `InstanceValidation.as`, `RoomPresence.as`, `RoomContext.as`, `SessionDiscovery.as`: account/session/authorization and room information.
- `RecordingDelivery.as`, `ReceiptTracking.as`: explicit delivery consent, archive receipts, retries, status.
- `RecorderBuild.as`: testing-only storage and origin.
- `AUDIT.md`: mapped triggers, routes, consumed fields and known verification gaps.
- `API-INVENTORY.md`: historical per-interface checklist with rebuild-specific notes.

Run `python test_source.py` (Windows: `py -3 test_source.py`) for static checks and package verification. This does not compile AngelScript or issue live HTTP requests.

Known gates: native Openplanet/MLFeed/MLHook signature verification, successful native compilation, live responses and response schemas, club/room ID resolution, runtime recording and upload/recovery, and human audit. Unknown stable room IDs must not be assumed verified. The rebuild is based on the earlier source-only candidate (e124ebb5d65238c5edb2bd883e1f0611dbde193e), not a tested production release. Accurate AI-assistance disclosure remains required.
