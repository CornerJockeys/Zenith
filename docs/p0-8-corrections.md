# P0-8 — Corrections and reconciliation

## Initial integrated implementation

0078 establishes an immutable administrator-only match/scrim correction journal. A hold pins current source context, generation and previous revision; it never modifies original publications, NCP votes, accepted results, raw evidence, or ledgers. Exact retries return the original row; concurrent context changes, non-admins and conflicting decisions fail closed. Reaffirmation requires explicit original-validity attestation, same pinned source context and, for matches, a unique integrity-checked original without unresolved source issues. Reaffirmation is withdrawal of a dispute, not a substitute for verification. Changed evidence cannot be reaffirmed via this route. Scrim authority locks remain closed.

GET/POST /api/activity/admin/corrections/{match|scrim}/{targetId}; Activity league-admin correction review panel. Shows source/revision/generation and dependent usage/suspension/point/Elo counts before confirmation. History bounded to latest 100. No automatic economic changes.

Holds add unresolved status to competition feed consumers (standings, statistics, usage, playoff qualification) and bump generation so projections/cache cannot reuse old values. Existing point awards become stale and point previews unknown during a hold; no points removed from history. Elo state fails closed for the affected season after a held or stale applied session, since opponent effects propagate. Historical read uses current source integrity conservatively, not reconstructed historical dispute state. SQL prevents new usage, suspension service and scrim economy applications from held sources; further suspension service for an affected case is blocked. **Existing served suspension credit, release, roster reinstatement, and historical reviewed eligibility are not automatically reversed**: policy and targeted reconciliation still required. Original published match remains visible through non-projection publication readers; correction badge/consumer audit remains outstanding. Do not commission as a complete correction system.

Added pure cross-session Elo replay preview with explicit seeds, historical policy revisions and complete ordered placement inputs. It rejects overlapping/same-second session chronology and never writes ratings. No persisted replay lineage or trusted source adapter yet. Current salary remains independent; weekly snapshots and historical roster cap accounting are not automatically rewritten.

## Remaining before implementation closeout

- Reviewed replacement result/NCP supersession with immutable successor artifacts and canonical source selection across all consumers, including original match UI/API; actual accepted replacement evidence must satisfy verification.
- Scrim scoring/development review supersession and accepted result replacement once authoritative source available.
- Exact append-only corrected usage/point application and rating replay generations, atomic promotion and dependency validation. No invented compensation, no destructive ledger updates.
- Suspension service/reinstatement and historical eligibility correction policy; salary/snapshot supersession and cap audit where affected. Explicit decisions on already-served sanction, slot lineage, retroactive match eligibility and policy cutoffs; do not auto-resuspend.
- End-to-end correction and rebuild tests, dedicated correction history UX/paging, P0-9/10 source and acceptance dependencies.

Initial CI pending; no migrations applied remotely, no production deployment or policy change.
