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
