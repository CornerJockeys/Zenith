# P0-6 — Shared league data engine

## Development sequence

1. Canonical official competition input feed and source integrity.
2. Division-scoped roster and season-effective policy contracts.
3. Match/map outcomes and standings projections, with explicit standings/tiebreak rules.
4. Player/team statistics and coverage, excluding unvalidated current-run pace/placement.
5. Usage and historical eligibility/permission production (including NCP and playoff qualification rules).
6. Rebuild/recalculation contracts, read interfaces and integration tests. P0-8 owns authorized correction actions and superseding results; P0-7 owns scrim-specific ratings/salaries.

These are implementation batches, not a new league rulebook. Zenith is 2v2 with three rostered players per franchise per skill division. No imported MLE usage caps, ranking formula, substitution rule or NCP penalty values. Confirm these separately before calculating official outputs.

## Batch 1 — Official competition source feed

Migration 0041 indexes one event per immutable published match or processed NCP outcome in the same database transaction as the source insert. Every event has a league-scoped source reference and monotonically allocated event ID; global ID gaps across leagues are normal. Event order is ingestion order, not competitive chronology. Fixture season, stage, original round key, division field, opposing franchises, schedule version and scheduled start are frozen at source creation. Scheduled start is not actual finish. For pre-migration sources scope is explicitly legacy_unscoped; current fixture values are not backfilled as historical fact. Migration 0042 prevents modification of an original official NCP outcome and its associated processed case/votes. Corrections must append superseding events in P0-8.

Internal listCompetitionEvents returns bounded cursor pages with a fixed throughEventId watermark (1–100 rows). readCompetitionEvent independently validates exact source identity, canonical R2 publication pointer and body hash, frozen publication configuration version and verification history. No current roster/rule lookup, no legacy inline JSON fallback, no parser promotion. NCP reads validate recorded outcome, processed case, scope and bilateral votes; there is no fabricated score or player usage. Conflicting official sources, unscoped legacy events, incomplete snapshots and questionable bilateral authority are explicit issues, not accepted projection inputs. Integrity or source mismatch throws, so a future projection must retain the failure and never advance a complete coverage watermark past an unresolved event. Read operations are internal; no public HTTP endpoint or new background job.

New published payloads retain parser version, map occurrence index and final podium identity context alongside scoring rounds. Podium includes reported identities, not proof all occupants participated. Original published payloads are untouched, and missing historical podium IDs must not be reconstructed from mutable current names. Legacy parser timing/placement/warmup semantics remain unaccepted for unattended scoring. The feed carries official source provenance (normal vs Admin Push, human vs automatic) rather than altering the publication verdict. A published result is not necessarily sufficient for every metric: downstream projection contracts need to handle known gaps and distinguish no data from zero.

The feed is deliberately not a standings or usage ledger, and does not yet consume corrections. Regression covers event creation only on publication/NCP, exact historical snapshot selection, scope freezing, integrity failures, immutable NCP decisions and bounded pagination, legacy migration without invented scope and league isolation. No deployment or migration applied. CI and isolated D1 acceptance remain required.
