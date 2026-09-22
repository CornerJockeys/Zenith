# TM League API V1 Architecture

## Purpose

Define the V1 trust and API boundaries used by player-facing plugins, production tooling, Discord bots, backend services, and league operations without coupling clients directly to provider credentials or implementation details.

This document records the inherited V1 readiness rules and remains the architectural baseline for Zenith. It does **not** require every planned endpoint to exist before the corresponding Zenith module is commissioned.

## Core rules

1. **Reads expose league data. Writes express league/domain operations.**
2. **Openplanet plugins never receive direct Nadeo authority.**
3. **Provider APIs remain private implementation details.** No generic Nadeo proxy endpoint is permitted.
4. **Trusted services construct provider requests from validated league state and reviewed plans.**
5. **Every privileged mutation is authenticated, authorized, auditable, and idempotent.**
6. **Reviewed plans are immutable for execution purposes.** Provisioning must bind to the reviewed plan revision/hash.
7. **Operator identity and provider identity are separate audit concepts.**
8. **Provider credentials and authorization headers are never returned to plugins or written to audit records.**
9. **Raw evidence is retained; canonical verified state is derived from it.**

## API domains

The current Worker may continue to expose existing `/v1/...` routes. These are logical domains, not a requirement to rename stable public URLs.

```text
public data
  players
  teams
  maps
  leaderboards
  eligibility/status

ops control
  reviewed plans
  rooms
  match operations
  audit/status

auth
  short-lived scoped operator sessions/capabilities

submissions
  recorder submissions
  replay/manual uploads
  verification status
```

## OPS control plane

The OPS plugin and Discord bot are clients of a trusted OPS control plane. The first implementation may physically live beside the OPS bot or current backend, but the contract must not make the Discord bot itself the permanent API boundary.

```text
Openplanet OPS/PROD ----\
                        >---- Trusted OPS control service ---- shared/room-provisioning ---- Nadeo
Discord OPS bot -------/
```

The control service is responsible for:

- authenticating the operator/session;
- authorizing the requested league operation;
- loading and validating the reviewed plan;
- verifying the reviewed plan revision/hash still matches;
- recording audit intent before provider mutation;
- enforcing idempotency/reconciliation;
- executing the provider operation;
- returning a sanitized league-operation result.

### Operation-oriented endpoints

Good boundary examples:

```text
GET  /v1/ops/rooms/plans/:planId
POST /v1/ops/rooms/plans/:planId/review
POST /v1/ops/rooms/plans/:planId/provision
GET  /v1/ops/rooms/:operationId
POST /v1/ops/rooms/:operationId/deactivate
```

The exact URLs may evolve before implementation. The invariant is that clients request a **league operation**, not an arbitrary provider HTTP request.

Forbidden pattern:

```text
POST /nadeo/request
{
  "url": "...",
  "method": "PATCH",
  "body": { ... }
}
```

A generic provider proxy would effectively transfer Nadeo authority to the plugin and is outside the V1 design.

## Plan integrity

A reviewed plan must carry enough immutable identity to detect a time-of-check/time-of-use change.

Conceptual fields:

```text
planId
revision
planHash
reviewedHash
reviewedAt
reviewedBy
```

Provisioning fails closed if the current plan content does not match the reviewed revision/hash.

## Idempotent mutations

Every privileged mutation must accept or derive an idempotency identity so retries cannot create duplicate provider state after a lost HTTP response.

Conceptual request/result fields:

```text
operationId
idempotencyKey
operationType
planId
status
providerResult
```

If a retry repeats an already-started/completed operation, the service returns the existing operation/result instead of issuing a second blind provider write.

## Identity and audit model

Three identities are relevant:

### Actor/operator

Who requested the league action?

The selected league adapter determines the canonical authorization identity. In a Discord-driven operations model, Discord staff identity can be the actor key when staff roles and permissions are owned there; Trackmania account identity is corroborating context unless the selected league explicitly grants authority through it.

### Session/client identity

Which authenticated client/session carried the request?

Examples: `ops-plugin`, `prod`, or `discord`.

### Provider identity

Which automation/service account executed the provider request?

This is recorded as metadata only. Credentials are never logged.

A future audit record should be able to represent:

```text
operationId
leagueId
matchId
planId
planRevision

actor:
  discordUserId
  tmAccountId

session:
  sessionId
  source
  scopes
  issuedAt
  expiresAt

provider:
  provider
  providerAccountId
  clubId

request:
  operation
  planHash
  roomName
  maps
  settings

timeline:
  requestedAt
  authorizedAt
  reviewedAt
  startedAt
  finishedAt

result:
  status
  activityId
  internalRoomId
  joinReady

failure:
  stage
  errorCode
  sanitizedMessage
```

Never audit or return:

- Nadeo refresh/access tokens;
- `Authorization` headers;
- passwords or Ubisoft/Nadeo tickets;
- other reusable provider credentials.

## OPS/PROD capability sessions

Public/plugin deployments should use short-lived scoped sessions/capabilities rather than permanent embedded API keys.

V1 session policy:

- initial sliding lifetime: **60 minutes**;
- renewal: allowed only while the relevant authorized OPS/PROD surface/context is actively viewed, interacted with, or actively operating in an authorized live match/production context;
- simply leaving Trackmania/plugin running in the background does not qualify for renewal;
- expiry remains authoritative on the trusted service;
- the plugin may send a lightweight activity heartbeat, but cannot choose its own expiry;
- renewal preserves existing scopes and never silently escalates permissions.

Example scopes:

```text
room.read
room.plan
room.review
room.provision
room.deactivate
submission.read
submission.review
submission.reparse
match.read
match.manage
prod.control
stats.advanced
```

A one-hour sliding window prevents normal one-hour-plus broadcasts from losing authorization mid-match while still allowing abandoned sessions to expire.

### Current capability skeleton

The backend now has a contract-level capability implementation with these routes:

```text
POST /v1/auth/sessions
GET  /v1/auth/session
POST /v1/auth/session/activity
```

`POST /v1/auth/sessions` is a **trusted-service issuer endpoint**, not a plugin login endpoint. It requires a server-side issuer credential and creates a signed capability containing the league ID, Discord actor identity, optional Trackmania account identity, client/source identity, explicit scopes, session ID, issue time, last qualifying activity time, and expiry.

`GET /v1/auth/session` validates and inspects an existing capability without extending its lifetime.

`POST /v1/auth/session/activity` accepts only qualifying activity categories:

```text
surface_viewed
interaction
authorized_live_context
```

A successful activity call reissues the same session with the same actor/source/scopes and extends expiry to one hour from that qualifying activity. Background process existence is intentionally not a valid renewal signal.

The implementation also exports a reusable scope-enforcement helper for future protected routes. Arbitrary scopes cannot be minted; scopes are selected from the V1 allowlist.

### Capability safety boundary during bootstrap

The current signed capability layer is **authentication/authorization scaffolding only**. It does not by itself enable Nadeo mutations or convert currently public advanced-stat routes into protected routes.

Before any plugin-originated privileged write is enabled, the control plane still requires:

- real league staff authorization at issuance time;
- persistent audit records;
- practical session revocation/invalidations;
- reviewed-plan integrity checks;
- idempotency/reconciliation for provider mutations.

Before `stats.advanced` is treated as a true security boundary, the advanced-stat data route itself must enforce that scope. The existing account allowlist remains an advisory compatibility gate until that protected-data cutover occurs.

Capability configuration is intentionally fail-closed. If the signing or trusted-issuer secrets are not configured on the Worker, capability-session endpoints return `503 capability_sessions_not_configured` while existing public API routes remain available.

## Contract/package refinement

The current module graph can treat `backend.api` as both API contract and backend implementation. That is acceptable for current V1 work but should eventually be split.

Likely future boundary:

```text
shared.api-contract
  language-neutral schemas/contracts

backend.api
  implements shared.api-contract

plugins/bots
  consume shared.api-contract
```

Do not force this extraction before the V1 contract settles. It is a modularization refinement, not a launch blocker.

## V1 implementation order

1. Lock current public API behavior with smoke/sanity checks against league snapshots.
2. Verify the deployed API matches the intended release and selected league snapshots.
3. Add only the minimum privileged operation contracts required by commissioned Zenith modules.
4. Add operator-session/auth and audit persistence before enabling plugin-originated privileged writes.
5. Add reviewed-plan integrity and idempotent provider mutation before production-room writes are exposed through the control API.
6. Expand submissions/verifier/result contracts without weakening the trust boundaries above.
