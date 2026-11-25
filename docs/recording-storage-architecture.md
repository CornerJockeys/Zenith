# Zenith S1 recording and statistics architecture

## Agreed target

- D1 is authoritative for operational decisions (ratings, salaries, standings, usage, eligibility, scheduling, verification and correction receipts). Keep granular race data out of D1. Consolidate changed player rows on the hourly cycle; skip unchanged records.
- R2 holds private original evidence, normalized statistics, historical rating events, and versioned corrections. Keep separate seasonal match and scrim archives with shared statistical schemas and a session_type (MATCH or SCRIM).
- Preserve every authorized submission receipt, source identity and original bytes, including identical hashes and conflicting submissions. Hashes do not establish independent provenance. Keep raw warmups and non-scoring evidence; exclude them from official scoring.
- Match parsing/verification and verified competitive updates are immediate. Scrims and corrections run in the same hourly processing cycle; admin UPDATE NOW invokes that same pipeline, with audit and concurrency controls.
- Keep existing ELO methodology through testing. Preserve existing TM identifiers, plus rating/salary snapshots at session time. Leaderboards are division-wide with at least a full series participation; final salary weighting deferred. CIC reviews anomalies; flags are not rulings.
- Publish sanitized CSV and JSON datasets to cacheable object storage on changes, with a shared session_type field and separate match/scrim aggregates; partition by week, consolidate season exports weekly. Parquet deferred. Never expose private raw evidence in the public dataset endpoint.
- Graphics are client-side or authorized portable renderer; official graphics weekly. GitHub is for source, tests and legitimate recovery, not routine production processing.

## P0-1a — private raw evidence intake

The existing live manual adapter and verifier use match_replay_submissions, not the earlier match_submission_receipts foundation. Migration 0010 adds nullable raw object key and byte length to the active receipt table. Existing rows are untouched.

The manual adapter retains bounded original bytes before parsing. A private object is addressed by league, season, session type, session ID and receipt ID; the SHA-256 is recorded on the receipt. Each receipt owns its object; conditional creation prevents accidental overwrite. Retry of the same receipt/bytes does not rewrite unchanged D1 metadata. A failed parse retains the raw evidence and marks the receipt failed; malformed input is not published. Existing Discord dump copies remain for verifier compatibility during transition.

### Deployment prerequisite

Enable R2 in the Cloudflare account and create the **private** Standard bucket named zenith-recordings (or adjust the Wrangler binding to an existing approved private bucket). Do not enable public access or add an expiration policy to raw evidence before league retention decisions. The Worker binding is RECORDINGS_BUCKET. Confirm deployment credentials, migration application, R2 conditional behavior and live authorized intake in a test environment before merging/deploying. The branch does not provision a bucket.

### P0-1b — derived evidence storage

Migration 0011 adds nullable object references and SHA-256 values to parsed and publication records. New writes use private content-addressed R2 objects and a compact '{}' placeholder in legacy NOT NULL JSON columns. Parsed evidence pointer and receipt status are committed together in a D1 batch. Legacy inline records remain readable when no object pointer exists; missing or corrupt referenced objects fail closed. Existing publication authorization and verification gates remain in place. Historical backfill, real bucket integration testing and publication concurrency review remain outstanding.

### Remaining P0-1 work

- Backfill historical inline JSON only after verification. Remove mandatory Discord copies only after parity testing.
- Add the shared scrim intake and authenticated recorder delivery; the recorder scaffold is not functional live capture/delivery yet.
- Implement recovery/reconciliation for a receipt created before a failed R2 PUT, or an R2 object written before its receipt pointer update. Never delete evidence to resolve a failure.
- Review receipt authorization and independent-source rules, including administrative submissions, and correction handling for malformed or conflicting evidence.
- Validate all migrations and run integration tests against actual R2. No automatic deployment from this draft branch.

## Validation

Run Node 24: `node --disable-warning=ExperimentalWarning --test scripts/test-replay-r2-archive.mjs scripts/test-replay-manual-interactions.mjs`. The PR workflow includes these checks; the local fixture models the R2 interface and does not prove real bucket behavior.


## Platform-neutral submission policy (approved)
No PC-only recorder requirement, staff position, roster assignment, or submission-specific privilege may be a prerequisite for accepting official match evidence from an authenticated registered league player. Console players remain eligible for every franchise leadership position. Manual and recorder submissions enter the same private evidence pipeline. Record actual authenticated submitter identity, server receipt timestamp, source, claimed match/team, recording UUID where available, and evidence SHA-256. A claimed team is not proof of affiliation or independent evidence; determine credited provenance during verification. Preserve uncredited, conflicting and late submissions for review rather than rejecting them based on role, team membership or lateness. Keep technical authentication, size limits, bounded request handling and abuse protections; any upload session scope is issued without competitive role gating and is not a privileged staff permission.

Record expected room identity and room-password proof using server-keyed hashing with per-match context; do not expose or retain plaintext room passwords in recording evidence, datasets or logs. Room proof is a contextual signal, not proof of participation or independence; missing or conflicting proof is a review flag, not a reason to discard evidence. Do not treat a plain hash of a low-entropy room password as secure. Define a configurable expected submission window relative to the actual match completion (or explicitly labeled fallback when completion is unknown); record the deadline and flag receipts after it, without rejecting them. The default expected window is five minutes (300 seconds) after actual match completion. Historical retries preserve the first receipt timestamp and subsequent attempt provenance. Existing two-opposing-team independent evidence verification policy remains separate from intake acceptance; do not credit both teams simply because a submitter claims both. Admin review remains available for exceptions. Implementation must revise existing match and scrim authorization checks as applicable, add provenance/deadline fields and tests; no production deployment.


### Approved submission timing rule
Flag a new submission as late when its first server receipt timestamp is strictly later than the trusted actual match completion timestamp plus 300 seconds. Exactly five minutes is within the window. The threshold is a league setting defaulting to 300 seconds; preserve the applied deadline and its provenance. Never trust a client-supplied recording completion time alone to establish the deadline. If actual completion cannot yet be established, mark timing undetermined, retain the receipt, and reevaluate when reliable completion evidence arrives. Any provisional fallback must be explicitly labeled and must not establish a definitive late finding. Preserve original receipt time across retries; log retry attempts and distinguish first receipt from durable archive completion. Late evidence remains eligible for parsing and independent verification; the flag is not an automatic rejection, penalty or proof of manipulation. Equally, timely evidence never bypasses verification, room context checks, cross-source reconciliation or anomaly review. Tests must cover 299/300/301 seconds, unknown completion, corrected completion, delayed archival, duplicate retries and manual submissions.


## Submission datasets (CSV and JSON)
Include a match-linked submission dataset in the Data Hub schema, with one row/object per distinct receipt rather than per unique hash. Preserve match ID, season ID, original competitive week, actual match completion time when established, first server receipt time, archival time, source (manual/recorder), expected submission deadline, timing status (within_window/late/undetermined), processing status and revision/update time. Retain both original and corrected timing decisions in restricted audit history. Unknown values remain null. Late does not imply cheating or invalid evidence. Retries do not create extra distinct receipt rows; restricted attempt history retains retry timestamps.

Public sanitized export: expose match-linked receipt ID, source, timing fields/status, processing status and aggregate verification status; omit private evidence, Discord IDs, storage keys, raw hashes, room-password proof/hash and individual submitter identity. A separate authenticated staff dataset includes authenticated TMID, claimed franchise, independently credited franchise, evidence hash, room-proof outcome (matched/mismatched/missing/undetermined), provenance and retry history, verification findings and correction history. Do not export password material, keyed hashes of passwords, authentication secrets or raw evidence in either dataset. Public match-level aggregates expose receipt counts and timing counts without implying independent quorum from submission volume. Scrim exports follow the same schema where applicable, with session_type distinguishing MATCH/SCRIM; the five-minute match policy is not automatically imposed on scrims. Test datasets remain isolated and never appear in public production exports.

Use original competitive week for dataset partitioning even when a match is postponed; late arrivals and corrected completion times invalidate the affected historical partition. Retain hourly changed-partition and weekly season consolidation cadence. Export contracts must be versioned, and CSV/JSON must agree on values. This adds dataset requirements; public Data Hub publishing remains deferred until implemented and validated.
