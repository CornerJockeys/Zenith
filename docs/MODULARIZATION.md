# TM League Setup modularization

## Goal

Turn TM League Setup from a single kitchen-sink repository into a foundation that can be assembled from explicit modules without making every league carry every bot, plugin, overlay, runtime, or integration.

This is **not** another MLE-decentering pass. MLE remains a valid league implementation under `config/leagues/MLE/` and `bot/MLE/`. The modularization work is about dependency direction, optionality, packaging, and distribution boundaries.

`config/module-registry.json` is the initial descriptive module map. It does not change runtime behavior yet.

## Current state

The repository already has useful physical boundaries:

- league configuration under `config/leagues/<LEAGUE_ID>/`
- league-scoped bots under `bot/<LEAGUE_ID>/<BOT_TYPE>/`
- reusable libraries under `shared/`
- independent Openplanet plugin workspaces
- backend services under `backend/`
- development/reference material outside active source

The remaining problem is that several pieces are still **implicitly mandatory** because tooling and generated artifacts assume the full repository is present.

## Highest-value modularization blockers

### 1. League config synchronization assumes every module exists

`scripts/sync-league-config.mjs` currently:

- unconditionally requires scrim configuration files;
- validates scrim rules even when a league might not install the scrim module;
- always writes PROD outputs;
- always writes OBS outputs;
- always writes scrim-bot generated files;
- always writes OPS generated files;
- copies team logos from PROD assets into the shared Community-card asset tree.

That means removing any one of those consumers can make the configuration sync fail. The first functional modularization slice should make config synchronization capability-aware.

Target behavior:

```text
league config
    + selected module profile
            |
            +--> generate only installed consumer artifacts
            +--> validate only configuration required by installed modules
            +--> fail closed when an enabled module is missing required config
```

### 2. Backend data is not yet league-namespaced

`backend/api/src/index.js` imports snapshots such as `backend/data/players.json`, `maps.json`, `club-tags.json`, and `map-records.json` directly.

Those files currently represent the active MLE implementation. This is acceptable as league data, but the generic backend module cannot become independently reusable while its data location silently implies one global league.

Likely target:

```text
backend/data/
└── leagues/
    ├── MLE/
    │   ├── players.json
    │   ├── maps.json
    │   ├── club-tags.json
    │   └── map-records.json
    └── <OTHER_LEAGUE>/
```

with the API selecting an explicit league namespace or packaged active league rather than importing one global snapshot.

This migration should happen separately from the config-sync change because it touches deployed API data paths.

### 3. CI still assumes the complete MLE bot set exists

`check-generic-internals.yml` currently requires both:

```text
bot/MLE/scrim/
bot/MLE/ops/
```

That is useful today as a repository sanity check, but it conflicts with future profile-based distribution where a league may intentionally omit either module.

The CI rule should eventually validate **declared modules**, not hardcoded expected workspaces.

### 4. Presentation asset generation has an implicit PROD -> Community dependency

The league sync script currently treats `prod-plugin/assets/teams/<LEAGUE_ID>/` as the source for Community-card team logos.

That means the Community-card module cannot be packaged cleanly without PROD even though they are conceptually separate modules.

Long-term, canonical league presentation assets should live in a neutral league asset namespace and both modules should consume generated copies.

For example:

```text
config/leagues/<LEAGUE_ID>/assets/
└── teams/
```

or another neutral canonical asset tree.

Do not move these assets until the generation paths and plugin packaging expectations are mapped; this is a dependency cleanup, not just a folder rename.

## Initial module classes

### Foundation

Required to provide the reusable league platform itself:

- `foundation.league-config`
- `backend.api`

### Optional feature modules

A league should eventually be able to include or omit these independently, subject to declared dependencies:

- `shared.room-provisioning`
- `shared.community-card`
- `plugin.ops`
- `plugin.prod`
- `plugin.community`
- `overlay.obs`
- `bot.scrim`
- `bot.ops`

Future feature modules such as Events and report-card generation should enter the registry rather than becoming new implicit repository-wide dependencies.

### Development / non-distribution material

- Nadeo auth/Openplanet test tooling
- `reference/`

### Runtime data

- generated scrim runtime archives and similar operational output

Runtime data should not be treated as source required to install a module.

## Dependency rules

1. Foundation code must never depend on an optional module.
2. Optional modules may depend on foundation contracts and explicitly declared shared modules.
3. One optional module should not silently use another module as its configuration or asset source.
4. League-specific behavior stays under league configuration, league bot workspaces, adapters, or league data namespaces.
5. Generated output is not canonical source.
6. Disabled/unselected modules must not be required by sync, CI, build, or packaging steps.
7. Distribution profiles must be additive and fail closed: if a selected module lacks a dependency, packaging should fail instead of silently including unrelated code.
8. Private/owner-only modules must be representable without leaking their source into distributable profiles.

## Planned implementation order

### Slice 1 — explicit module registry

Status: started.

- add a descriptive module registry;
- classify current top-level systems;
- document dependency direction;
- make no runtime changes yet.

### Slice 2 — capability-aware config synchronization

Refactor `sync-league-config.mjs` so the selected module set determines:

- which config files are required;
- which validations run;
- which generated outputs are written or checked.

MLE's current full setup should remain behaviorally identical when all of its current modules are selected.

### Slice 3 — profile validation

Introduce named profiles such as:

```text
foundation
mle-testing
mle-production
```

A profile declares modules; tooling resolves transitive dependencies and rejects missing/conflicting modules.

`mle-testing` is the natural first full profile because it can include development/test tooling while production remains more restrictive.

### Slice 4 — neutral canonical assets

Remove implicit PROD ownership of assets consumed by other modules.

### Slice 5 — backend league data namespaces

Move backend snapshots behind an explicit league selection/data adapter without changing public API contracts unnecessarily.

### Slice 6 — profile-aware CI and packaging

CI should test the module graph and selected profiles. Packaging should be able to emit a clean tree containing only the selected foundation + modules + league implementation.

## Definition of modularized

The repository is modular enough for V1 when we can take a clean checkout and produce at least two valid distributions without manual file surgery:

1. a minimal foundation profile; and
2. an MLE testing profile containing the desired MLE modules.

Removing an optional module from a profile must not break unrelated configuration sync, CI, or runtime builds. Missing required dependencies must produce an explicit validation error.
