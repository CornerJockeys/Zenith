# TM League API

This directory is the source of truth for the Cloudflare Worker that exposes Zenith's Trackmania league backend API while retaining reusable TM League API contracts.

## Runtime

- Worker name: `tm-league-api`
- Worker URL: `https://tm-league-api.mschifanoiii.workers.dev`
- Entry point: `src/index.js`
- Active league: selected by `backend/data/active-league.json`
- Snapshot source: `backend/data/leagues/<LEAGUE_ID>/`

Cloudflare is the runtime. Changes should be made here first and deployed through `.github/workflows/deploy-backend.yml`.

## League data selection

Zenith currently uses:

```text
backend/data/
├── active-league.json
└── leagues/
    └── Zenith/
        ├── players.json
        ├── maps.json
        ├── map-records.json
        ├── club-tags.json
        └── prod-whitelist.json
```

`backend/api/src/league-data.js` is the adapter boundary. Reusable API code consumes that adapter rather than importing league snapshot files directly.

The initial Zenith snapshots are intentionally empty until authoritative Zenith roster, map, club-tag, record, and production-access sources are connected.

## API v1

### Health

- `GET /v1/health`

Health responses expose `leagueId` and `playerIdentitySchemaVersion` so consumers can verify the packaged league and identity contract.

### Players

- `GET /v1/players/account/:accountId`
- `GET /v1/players/discord/:discordId`
- `GET /v1/players/tmid/:tmid`
- `GET /v1/players/name/:leagueName`
- `GET /v1/players/search?q=<query>&limit=<1-25>`

Trackmania account ID remains the canonical Trackmania identity. Discord ID is the canonical Discord identity used for bot/player resolution. Discord usernames are presentation metadata only.

`leagueName` is the reusable league-facing name. The API still accepts the legacy `mleName` snapshot field as a compatibility fallback in existing generic code paths; new Zenith data and new consumers should use `leagueName`.

### Teams

- `GET /v1/teams`

### Maps and leaderboards

- `GET /v1/maps/:mapUid`
- `GET /v1/maps/:mapUid/leaderboards/:division`

Leaderboard records expose `leagueName` through the same identity normalization.

## Temporary scrim runtime archive

During development, trusted bot processes can persist lifecycle artifacts through the Worker:

- `POST /v1/runtime/scrims/:scrimUid/session`
- `POST /v1/runtime/scrims/:scrimUid/submission`
- `POST /v1/runtime/scrims/:scrimUid/result`

The Worker writes wrapped payloads to `runtime/scrims/<scrimUid>/<artifact>.json` in `CornerJockeys/Zenith` on `main`.

Required bindings/secrets:

- `TM_LEAGUE_API_WRITE_TOKEN`
- `GITHUB_RUNTIME_TOKEN`
- `TM_RUNTIME_REPOSITORY_OWNER`
- `TM_RUNTIME_REPOSITORY_REPO`
- `TM_RUNTIME_REPOSITORY_BRANCH`

The repository values are non-secret deployment configuration in `wrangler.jsonc`. Tokens are Cloudflare secrets and must never be committed or bundled into a plugin.

## Temporary compatibility routes

Previous unversioned routes remain available while consumers migrate to `/v1`:

- `GET /health`
- `GET /teams`
- `GET /players/:accountId`
- `GET /maps/:mapUid`
- `GET /maps/:mapUid/leaderboards/:division`

New consumers should use `/v1` routes.

## Next backend slices

Planned work includes Discord player fallback resolution, scrim/match contracts, replay submission, verification orchestration, replay parsing, recorder submissions, and admin tooling.
