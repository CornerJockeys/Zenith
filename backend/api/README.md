# TM League API

This directory is the source of truth for the Cloudflare Worker that exposes the Trackmania league backend API.

## Runtime

- Current deployed Cloudflare Worker name: `mle-tm-temp-api`
- Worker entry point: `src/index.js`
- Temporary data source: generated repository snapshots under `backend/data/`

The Worker name and hostname are legacy deployment identifiers and are being migrated separately from application internals so existing consumers are not broken by a source-only rename.

Cloudflare is the runtime. The code and configuration in this directory are the canonical copy that should be changed first and then deployed.

## API v1

### Health

- `GET /v1/health`

The service identifies itself as `tm-league-api` regardless of the current legacy Worker hostname. Health responses expose `playerIdentitySchemaVersion` so consumers can distinguish the neutral player-identity contract from the underlying snapshot schema.

### Players

- `GET /v1/players/account/:accountId`
- `GET /v1/players/discord/:discordId`
- `GET /v1/players/tmid/:tmid`
- `GET /v1/players/name/:leagueName`
- `GET /v1/players/search?q=<query>&limit=<1-25>`

Trackmania account ID remains the canonical Trackmania identity. Discord ID is the canonical Discord identity used for bot/player resolution. Discord usernames are not used for identity matching.

`leagueName` is the reusable league-facing player name exposed by the API. During the MLE compatibility window, snapshots that only contain `mleName` are normalized into `leagueName`, and responses continue to include `mleName` when MLE supplied it. New generic consumers should use `leagueName`; MLE-specific adapters may continue to read `mleName` where their downstream schema still requires it.

The `/v1/players/name/:leagueName` route keeps the same URL shape used by existing callers; only the field semantics are generalized.

### Teams

- `GET /v1/teams`

### Maps and leaderboards

- `GET /v1/maps/:mapUid`
- `GET /v1/maps/:mapUid/leaderboards/:division`

Leaderboard records expose `leagueName` using the same compatibility normalization as player records.

## Temporary scrim runtime archive

During development, the scrim bot can persist lifecycle artifacts through the Worker:

- `POST /v1/runtime/scrims/:scrimUid/session`
- `POST /v1/runtime/scrims/:scrimUid/submission`
- `POST /v1/runtime/scrims/:scrimUid/result`

The Worker wraps the submitted payload and writes it to `runtime/scrims/<scrimUid>/<artifact>.json`. This is temporary storage until the permanent database is ready.

The endpoint uses these Worker bindings/secrets:

- `TM_LEAGUE_API_WRITE_TOKEN`: preferred shared bearer token used by trusted bot processes.
- `MLETM_WRITE_TOKEN`: legacy fallback accepted temporarily by existing deployments.
- `GITHUB_RUNTIME_TOKEN`: fine-grained GitHub token with Contents read/write access to the configured runtime repository.
- `TM_RUNTIME_REPOSITORY_OWNER`: optional runtime archive repository owner.
- `TM_RUNTIME_REPOSITORY_REPO`: optional runtime archive repository name.
- `TM_RUNTIME_REPOSITORY_BRANCH`: optional runtime archive repository branch.

If the runtime repository bindings are absent, the Worker temporarily falls back to the historical `CornerJockeys/MLETM` `main` target. That fallback should be removed only after the production Worker has been explicitly configured for the new private runtime destination.

Neither secret belongs in the repository or plugin.

## Temporary compatibility routes

The previous unversioned routes remain available for the current plugin/leaderboard implementation while consumers migrate to `/v1`:

- `GET /health`
- `GET /teams`
- `GET /players/:accountId`
- `GET /maps/:mapUid`
- `GET /maps/:mapUid/leaderboards/:division`

New consumers should use `/v1` routes.

## Temporary storage

The current Worker imports generated JSON snapshots from `backend/data/`. This is intentional for development and beta work and can later be replaced by the permanent database without changing the public API contract.

Current snapshots include:

- `players.json`
- `maps.json`
- `map-records.json`
- `club-tags.json`

Runtime scrim artifacts are stored separately under `runtime/scrims/` so writes do not touch the Worker deployment source tree.

## Next backend slices

Planned consumers and extensions include:

1. Discord player fallback resolution by Discord ID.
2. Scrim/match creation contracts.
3. Replay submission and manual Discord upload flow.
4. Verification orchestration, including Nadeo Live Match evidence.
5. Replay parser integration.
6. Recorder submissions.
7. Admin tooling.
