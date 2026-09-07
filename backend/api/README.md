# TM League API

This directory is the source of truth for the Cloudflare Worker that exposes the Trackmania league backend API.

## Runtime

- Canonical Cloudflare Worker name: `tm-league-api`
- Canonical workers.dev URL: `https://tm-league-api.mschifanoiii.workers.dev`
- Legacy compatibility Worker name: `mle-tm-temp-api`
- Worker entry point: `src/index.js`
- Temporary data source: generated repository snapshots under `backend/data/leagues/<LEAGUE_ID>/`

Consumer defaults now point at the canonical `tm-league-api` Worker. The deploy workflow still publishes the same backend code to `mle-tm-temp-api` first for a short compatibility window so already-installed clients with a persisted legacy URL remain current. The legacy Worker can be retired after those clients are no longer expected in active use.

Cloudflare is the runtime. The code and configuration in this directory are the canonical copy that should be changed first and then deployed.

## League data selection

Backend snapshots are explicitly league-scoped:

```text
backend/data/
├── active-league.json
└── leagues/
    └── MLE/
        ├── players.json
        ├── maps.json
        ├── map-records.json
        ├── club-tags.json
        └── prod-whitelist.json
```

`backend/data/active-league.json` selects the packaged league. `src/league-data.js` is the adapter boundary that maps a supported league ID to its snapshots. The API no longer treats one set of root-level files as an implicit global league.

The root-level snapshot files are temporarily retained as compatibility copies while external generation/update jobs are migrated to the namespaced location. Reusable API code must use `league-data.js`, not those compatibility paths.

## API v1

### Health

- `GET /v1/health`

The service identifies itself as `tm-league-api` on both Worker deployments. Health responses expose `leagueId` and `playerIdentitySchemaVersion` so consumers can identify the packaged league and distinguish the neutral player-identity contract from the underlying snapshot schema.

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

- `TM_LEAGUE_API_WRITE_TOKEN`: shared bearer token used by trusted bot processes.
- `GITHUB_RUNTIME_TOKEN`: fine-grained GitHub token with Contents read/write access to the configured runtime repository.
- `TM_RUNTIME_REPOSITORY_OWNER`: runtime archive repository owner.
- `TM_RUNTIME_REPOSITORY_REPO`: runtime archive repository name.
- `TM_RUNTIME_REPOSITORY_BRANCH`: runtime archive repository branch.

The three `TM_RUNTIME_REPOSITORY_*` values are non-secret deployment configuration and are defined in `wrangler.jsonc` as `CornerJockeys/tmleaguesetup` on `main`. Runtime archive writes do not have an MLE repository fallback. If any required binding is absent, the write endpoint returns `runtime_archive_not_configured` rather than writing to an implicit destination.

`TM_LEAGUE_API_WRITE_TOKEN` and `GITHUB_RUNTIME_TOKEN` are Cloudflare secrets and must never be committed to the repository or included in a plugin.

## Temporary compatibility routes

The previous unversioned routes remain available for the current plugin/leaderboard implementation while consumers migrate to `/v1`:

- `GET /health`
- `GET /teams`
- `GET /players/:accountId`
- `GET /maps/:mapUid`
- `GET /maps/:mapUid/leaderboards/:division`

New consumers should use `/v1` routes.

## Temporary storage

Repository snapshots remain intentional for development and beta work and can later be replaced by the permanent database without changing the public API contract. The active snapshots live under `backend/data/leagues/<LEAGUE_ID>/` and are selected through the league-data adapter.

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
