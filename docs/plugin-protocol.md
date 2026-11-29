# Zenith plugin and shared client protocol

Implementation inventory at validated code baseline 49ecfd7 (8/8 CI); proposed Integration A endpoints/DTOs below are not implemented by this document. The Worker owns authorization, league rules, evidence acceptance and publication. See [API architecture](API-ARCHITECTURE-V1.md), [storage](recording-storage-architecture.md), [integration roadmap](client-integration-roadmap.md).

## Existing recorder transport

| Method/path | Authentication / scope |
|---|---|
| POST /v1/recorder/pairings | public challenge, rate limited; returns pairingId, private secret, userCode, expiry, poll interval |
| POST /api/activity/recorder/pairing/approve | fresh Discord Activity owner authorization; X-Zenith-Pairing-Code |
| POST /v1/recorder/pairings/:pairingId/redeem | private pairing secret; approved owner only, retry-safe device redemption |
| POST /v1/recorder/devices/:deviceId/renew | private device credential; current binding and revocation checked |
| POST /v1/recorder/devices/:deviceId/revoke | private device credential; idempotent revocation |
| GET /api/activity/recorder/devices | authenticated owner only |
| POST /api/activity/recorder/devices/:deviceId/revoke | authenticated owner only |
| GET /v1/recorder/{matches\|scrims}/:id/context | device-bound recorder submission.upload bearer; known registered identity; scrim participant scope |
| POST /v1/recorder/{matches\|scrims}/:id/recordings | same device-bound bearer; raw JSON upload, validated receipt provenance |

Pairing/device secrets use Authorization Bearer on redemption/renew/revoke; do not transfer Discord OAuth credentials to the plugin. Device access capabilities are one hour and renewed in memory. Revocation invalidates device-bound capabilities. Local storage fallback is not encrypted/OS-backed by assertion. Testing is isolated and explicitly commissioned; testing router exposes a limited allowlist and synthetic season sandbox-weekend, with operator-only approval/diagnostics in place of production Discord actions. Do not broaden sandbox access implicitly. Recorder base URL is fixed to testing for current package. Production and test credentials/data remain separate.

Context returns sessionType (matches/scrims), sessionId, seasonId, status and expectedRoom; match also scheduleVersion, roundKey, division, manualRoomNumber. Expected room may be null, stale, reported-only, planned, failed or closed. It is evidence, not join authorization. Manual room number is not native server identity. Current match context is intentionally broader than team membership to support evidence submission; scrim context is scoped to registered participants. No credentials are returned. Cached scope may change; do not silently select a different session or bind to stale context.

Upload headers: Authorization Bearer capability, Content-Type application/json, X-Recording-Id stable UUID, X-Recording-Filename .json (<=255 characters), X-Franchise-Key required for matches. Current max 5 MiB raw body. Same immutable bytes/UUID/scope and attribution for retry; conflict is not permission to overwrite. Match receipt service validates claimed franchise against current roster or permitted franchise staff; registered submitters outside these may retain uncredited evidence. Scrims require registered session participant. Do not assume team credit from user input or exclude legitimate manual evidence. Success: status=archived, archived=true, receiptId, sha256, byteLength, processing=queued; verify all local pin fields before acknowledging. 400 invalid metadata/body, 403 authorization, 409 identity conflict, 413 too large, 415 wrong media, 503 unavailable/unconfirmed are existing broad error classes; auth responses have their own codes. Archive is not parsing, acceptance, quorum or publication. Keep originals, conflicting/duplicate receipts, consent and provenance; preserve raw non-scoring rounds.

## Integration A proposed shared contracts (pending implementation)

A1 — bounded authenticated session discovery. Shared domain service takes server-resolved league and actor, explicit environment and time; transport-specific auth at Worker/Activity/Discord boundaries. Recorder route proposal GET /v1/recorder/sessions; return current/relevant scheduled fixtures and registered scrims in deterministic bounded pages, with stable identity, display labels, lifecycle, current revision/scope and sanitized room summary. Choose exact time window/page size in implementation and document it. Explicit completeness/continuation and stale-source handling; no implicit global match listing, no unscoped lookup, no room credentials, no player account IDs, no provider write. Match membership/leadership discovery is a convenience, not an intake authorization gate: retain existing manual match lookup and uncredited intake. Scrim discovery remains exact participant scoped. Never use name matching as definitive room binding; ambiguous/unknown room requires user selection or manual capture. A discovery DTO is not a readiness grant.

A2 — backend-derived submission attribution options using existing receipt authorization; distinguish eligible current credited options, possible uncredited evidence and ambiguity. Keep claimed selection pinned to immutable consent; revalidate on submission, never rewrite past provenance or choose a franchise silently when multiple choices. Preserve existing receipt idempotency and registered manual intake.

A3 — owner-only receipt/status read. Distinguish local capture/consent, archived, processing, parsed/review/failed, opposing evidence outstanding and canonical verification/publication; include scope/revision and correction awareness. Reuse match-submission status and canonical outcome services rather than infer publication from a receipt. Do not expose other submitters' private identities, raw bytes, staff findings or credentials. Scrim reviewed candidate is not official credit. Explicit unknown/stale/unavailable states.

A4 — consistent DTO/error contract and cross-client regression. Transport-neutral domain reads; exact identity/permission and revision checks, bounded reads, no secret material, no new provider authority. Document implemented route and errors with tests before plugin wiring. No changes to approved competition rules or two-independent-opposing-team verification quorum. No production flag activation.

## Related client surfaces

Discord Worker /interactions is primary match/league interaction entry; existing /match, /replay, /schedule and team/player/quarantine commands reuse backend services. Activity owns existing guided/detail views and admin review. Scrim coordinator owns PostgreSQL queues, activation and room journals; D1 owns league authority. PROD/COM consume narrow approved public/authorized reads later, never provider credentials or a second official result source.

### Implemented A1 discovery (CI pending)

A1 first implementation: shared discoverPlayerSessions read plus device-bound GET /v1/recorder/sessions in production and commissioned sandbox routers. Active registered identity; current active-season franchise affiliation (roster or actual GM/AGM/captain) for scheduled/played fixtures from 24h prior to seven days ahead; exact registered participants for collecting or recently closed scrims (24h). Ten rows/page with deterministic time/type/ID order and explicit continuation; five-minute cursor pinned to actor, league, environment, as-of and observed verification generation; each page re-evaluates scope and checks repeated reads. Cursor is not authority, live listing is not a globally immutable snapshot. Only current reported room summary; stale/uncertain identities suppressed, legacy/manual lookup retained, no automatic binding or join grant. No changes to manual intake, credit, queue or provider authority. Regression added to full-schema suite; CI pending. Next: observe CI and repair if needed, then A2 attribution options.

GET accepts only optional cursor; 400 invalid query/cursor, 403 inactive or unauthorized player/device, 409 changed context (restart discovery), 503 unavailable. DTO schema zenith.session-discovery.v1 includes asOf, generation, sessions, hasMore, nextCursor, coverage=relevant_live_list, manualCaptureAllowed=true, automaticBindingAllowed=false, joinAuthorized=false. No receipt changes. Time/page/expiry are engineering defaults, not league rules; fresh selected session context remains required.
