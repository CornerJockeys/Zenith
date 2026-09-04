# TM League API

This directory is the source of truth for the Cloudflare Worker that exposes the Trackmania league backend API.

## Runtime

- Canonical Cloudflare Worker name: `tm-league-api`
- Legacy compatibility Worker name: `mle-tm-temp-api`
- Worker entry point: `src/index.js`
- Temporary data source: generated repository snapshots under `backend/data/`

The deploy workflow intentionally publishes the same backend code to both Worker names during the infrastructure migration. It deploys `mle-tm-temp-api` first so existing consumers remain current even if creation/update of the generic Worker fails, then deploys the canonical `tm-league-api` Worker from `wrangler.jsonc`.

Existing consumer defaults remain on the legacy workers.dev URL until the generic Worker has the required production secrets and runtime-repository bindings. After that cutover is verified, consumer defaults can move to the generic URL and the legacy deployment can be retired in a separate change.

Cloudflare is the runtime. The code and configuration in this directory are the canonical copy that should be changed first and then deployed.

## API v1

### Health

- `GET /v1/health`

The service identifies itself as `tm-league-api` on both Worker deployments. Health responses expose `playerIdentitySchemaVersion` so consumers can distinguish the neutral player-identity contract from the underlying snapshot schema.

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

The new `tm-league-api` Worker should not become the default write target until its secrets and `TM_RUNTIME_REPOSITORY_*` bindings are configured. If the runtime repository bindings are absent, the code still temporarily falls back to the historical `CornerJockeys/MLETM` `main` target so the legacy Worker remains compatible during migration.

That historical repository fallback is the final runtime-archive compatibility dependency. Remove it only after the canonical Worker has an explicit private runtime destination and archive writes have been verified there.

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
