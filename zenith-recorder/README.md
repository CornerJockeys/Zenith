# Zenith Recorder — independent implementation

The player evidence recorder is a standalone Openplanet plugin, independent of `prod-plugin`. Do not copy/import legacy recorder implementations or turn the broadcast plugin into a second official intake pipeline. Existing game API calls can inform independently verified observation adapters.

## Current implementation (0.0.13 metadata; revised source on draft PR #25)

| Module | Responsibility |
|---|---|
| Main.as | lifecycle, capture controls and optional room-presence setting |
| RoomPresence.as | authenticated central room/map approvals, opted-in latest room presence and bounded reporting |
| Pairing.as | persistent device pairing, renewal, local credential storage and revocation |
| RoomContext.as | authenticated selected match/scrim scope and expected room identity |
| SessionDiscovery.as | bounded relevant-session pages, explicit selection, advisory native login comparison and fresh context request |
| GameplayCapture.as | read-only MLFeed V4/native observation polling, round/map/player/finish/respawn/team context |
| CaptureJournal.as | append-only event history, local checkpoint snapshots and finalization |
| RaceEvents.as | observed round/session boundaries |
| CheckpointSpeed.as | bounded checkpoint speed estimates with provenance and freshness |
| RecordingDelivery.as | local recovery, explicit consent, pinned bytes/hash/UUID, retry and durable receipt acknowledgement |
| ReceiptTracking.as | one explicitly tracked owner receipt, bounded status refresh and independent official-result presentation |
| LocalRecordingManager.as | protection/pause journal, verified exact export, original retry and retention preview |

The source is wired to gameplay observation APIs but has not been compiled or accepted in live Openplanet/Trackmania. Native room/roster, warmup, finish-placement, remote telemetry and mixed-platform semantics are not commissioned. Unknown observations remain unknown; best time is not current-run time, and rank/points/polling order is not official placement. Preserve every raw round including warmups, partial and non-scoring observations. Backend owns classification, verification and result publication.

## Authentication, delivery and evidence

The development build targets the fixed isolated testing Worker. Pairing uses a public short-lived code approved by the account owner and a private device credential. Device-bound upload capabilities are short lived; local credential storage is not claimed to be encrypted or OS-backed. Do not put credentials into recording files, settings, logs or URLs.

Explicitly consent to submission of the original local JSON bytes; upload to the authenticated backend, which archives private originals in R2 and records receipt/provenance in D1. A successful archive acknowledgement confirms receipt ID, SHA-256 and byte length, **not** parsing or verification. Identical hashes do not prove independent evidence. Preserve conflicting receipts and originals. Legacy Discord dump references are transitional, not the target archive. IB2 loads backend-derived match attribution options, requires explicit selection including @uncredited, and displays actual archive credit separately from claimed attribution. Historical consent and receipt files remain compatible; missing historical credit is unknown. A registered non-rostered submitter may provide uncredited evidence. Scrim intake requires registered participant scope.

Manual selection and local capture remain possible when room assignment is unknown. Current upload ceiling is 5 MiB (4 MiB warning); oversized recordings remain local. Cumulative snapshots can grow rapidly. IB4 adds persistent local protection/pause, exact verified export, original UUID retry/re-upload, orphan consent detection and retention-age preview (7/14/30/90 days or indefinitely, default 30). Actual deletion stays disabled pending isolated runtime acceptance; old acknowledgment age remains unknown. Large-file delivery and automatic unattended session discovery remain incomplete. IB1 adds explicit refresh/next-page and selection in the Capture window; it never arms automatically. Selected scope changes require re-selection or explicit manual fallback.

## Build and next work

`python3 scripts/package-zenith-recorder.py` produces the reproducible testing .op archive/checksum; profile CI packages sources, not AngelScript compilation. Install MLHook and MLFeedRaceData for the isolated package and inspect Openplanet compiler/runtime logs. No production package or activation implied.

Read [requirements](REQUIREMENTS.md), [current protocol](../docs/plugin-protocol.md), [integration roadmap](../docs/client-integration-roadmap.md), [storage architecture](../docs/recording-storage-architecture.md) and [sandbox runbook](../docs/sandbox-testing-runbook.md). Integration A establishes discovery, attribution and receipt/status contracts; Integration B connects these to recorder UX while preserving manual fallback. P0-10 acceptance requires real isolated multiplayer evidence before release.

IB3 tracks one archived receipt at a time while the Recordings window is open. Status checks never trigger uploads or modify consent/acknowledgment. Current match publication, NCP, correction hold and scrim review are distinct from evidence processing. No live Openplanet validation yet.

Manual-room capture/archival is independent of direct Zenith-to-Nadeo API authentication; the plugin observes the normally connected game and sends evidence to Zenith. Provider room automation is deferred. Current parser output remains observational, not accepted official scoring; see IG-REC-12 and match/scrim source acceptance gates.


### Local recording folder separation — user direction (2026-11-30)

User requests separate local folders for match and scrim recordings. Current CaptureJournal writes session snapshots under ZenithRecorder/, RecordingDelivery and LocalRecordingManager keep sidecars in that root, recovery indexes that root non-recursively, and manual exports use ZenithRecorderExports/. Proposed layout: Matches/, Scrims/, and Unassigned/ under the recording root, with corresponding categorized manual exports; unbound/ambiguous captures must remain recoverable without guessing association. Classify from explicit validated session type, never filename or folder membership; retain capture identity, recording UUID, exact raw/pinned bytes, consent and archive acknowledgment, and keep credentials separate. A user move or later association change must not authorize submission or silently rewrite evidence. Preserve discovery of existing flat-layout journals and sidecars; do not destructively migrate or clean up legacy data. Implement path resolution across capture, recovery, delivery, local management and export together, with collision, interruption, retry, reclassification and retention tests, plus live Openplanet filesystem acceptance. Proposed folder names are not final; no new retention or deletion policy. Track as recorder follow-up alongside ID3/ID4 and IF, no runtime changes in this documentation checkpoint.


### Recorder local folders implementation — development 0.0.9

IG-REC-13 source implementation: new captures with fresh backend-confirmed match/scrim context use ZenithRecorder/Matches or Scrims; manual/unbound captures use Unassigned. This categorization is an organizational hint only, not room/join/credit authority. Capture key and UUID remain independent of physical directory; scan legacy root plus the three known folders explicitly, reconcile snapshots using existing identity/prefix/pin checks, and do not derive association from paths. Keep UUID-keyed consent/receipt/decline/local protection/pause state in the existing stable root (no relocation or loss of old state on raw-file moves). Manual exports go to corresponding ZenithRecorderExports category using pinned consent type if present or recorded validated context, otherwise Unassigned; exact bytes/readback preserved. No automatic relocation of historical/unassigned captures, deletion or retention activation. Misplaced sidecars in categorized folders block affected recordings rather than treating state as absent; restore to original root for recovery. Source packaging and parser regression checks added; actual Openplanet compile, path/index behavior, folder failures, legacy recovery, moved raw files, conflicting pins and exact-byte exports remain uncommissioned acceptance tests. No deployment or remote migration. ID3a remains next after source CI.

### 2026-12-11 — Round 19 revised Recorder source status

The current draft PR #25 includes central room/map approval refresh and room-presence source, plus manual-room association support on the backend. Its `info.toml` and instance version are still `0.0.13` pending a deliberate release/version decision. All eight CI workflows passed on previous head `ec88dd2`, including source packaging, but native Openplanet/AngelScript compilation and current multiplayer runtime have **not** been demonstrated. The new feature endpoints require isolated backend integration/migration 0114 and configured approved rooms/maps; an absent central whitelist prevents new automatic approval, while manual local recording remains available. Presence is opt-in; do not claim complete room occupancy or spectator enumeration. Before a marketplace replacement attempt, verify native compile, local operation, source/manifest version consistency, distinct test credentials, backward compatibility and Openplanet's actual pending-review procedure. This review did not upload or release anything.
