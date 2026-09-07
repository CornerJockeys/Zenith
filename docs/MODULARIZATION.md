# TM League Setup modularization

## Goal

Turn TM League Setup from a single kitchen-sink repository into a foundation that can be assembled from explicit modules without making every league carry every bot, plugin, overlay, runtime, or integration.

This is **not** another MLE-decentering pass. MLE remains a valid league implementation under `config/leagues/MLE/` and `bot/MLE/`. The modularization work is about dependency direction, optionality, packaging, and distribution boundaries.

`config/module-registry.json` is the module map. Named profiles under `config/profiles/` select modules from that registry, and `scripts/resolve-module-profile.mjs` resolves their transitive dependencies.

## Current state

The repository already has useful physical boundaries:

- league configuration under `config/leagues/<LEAGUE_ID>/`
- league-scoped bots under `bot/<LEAGUE_ID>/<BOT_TYPE>/`
- reusable libraries under `shared/`
- independent Openplanet plugin workspaces
- backend services under `backend/`
- development/reference material outside active source

The remaining problem is that several pieces are still **implicitly mandatory** because data paths, CI, assets, and packaging still assume the full repository is present.

## Capability-aware league config synchronization

`scripts/sync-league-config.mjs` accepts an optional module selection:

```bash
node scripts/sync-league-config.mjs \
  --league MLE \
  --modules plugin.prod,overlay.obs,plugin.ops \
  --check
```

If `--modules` is omitted, the command keeps the historical full-consumer behavior for the current repository. When modules are supplied, the sync command:

- reads only config files required by the selected consumers;
- validates scrim policy only when `bot.scrim` is selected;
- validates leaderboard policy only when `plugin.ops` is selected;
- writes/checks only selected consumer artifacts;
- rejects unknown modules;
- rejects selected modules whose workspace is not present.

The foundation-only path can validate base league configuration without requiring scrim config or optional output workspaces:

```bash
node scripts/sync-league-config.mjs \
  --league MLE \
  --modules foundation.league-config \
  --check
```

A temporary exception remains for `shared.community-card`: its team logos are still sourced from `prod-plugin/assets`, so selecting Community-card sync without `plugin.prod` fails explicitly instead of silently creating a hidden dependency. That temporary relationship is recorded in `config/module-registry.json` and is removed in the neutral-assets slice.

## Named module profiles

Profiles are declared under:

```text
config/profiles/
```

Current profiles:

- `foundation` — reusable foundation modules only;
- `mle-testing` — active MLE modules plus Nadeo development tooling;
- `mle-production` — active MLE modules without development/reference/runtime material.

Resolve and validate a profile with:

```bash
node scripts/resolve-module-profile.mjs \
  --profile mle-testing \
  --check-paths
```

The resolver:

- rejects unknown module IDs;
- resolves transitive `dependsOn` relationships;
- detects dependency cycles;
- validates temporary sync dependencies;
- can verify that selected module paths exist;
- can emit a CSV module list for downstream tooling.

For example:

```bash
modules=$(node scripts/resolve-module-profile.mjs \
  --profile mle-testing \
  --format csv)

node scripts/sync-league-config.mjs \
  --league MLE \
  --modules "$modules" \
  --check
```

CI now exercises both direct module selection and named profile resolution.

## Remaining high-value modularization blockers

### 1. Backend data is not yet league-namespaced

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

This migration should happen separately because it touches deployed API data paths.

### 2. CI still assumes the complete MLE bot set exists

`check-generic-internals.yml` currently requires both:

```text
bot/MLE/scrim/
bot/MLE/ops/
```

That is useful today as a repository sanity check, but it conflicts with future profile-based distribution where a league may intentionally omit either module.

The CI rule should eventually validate **declared modules**, not hardcoded expected workspaces.

### 3. Presentation asset generation has an implicit PROD -> Community dependency

The league sync script currently treats `prod-plugin/assets/teams/<LEAGUE_ID>/` as the source for Community-card team logos.

That means the Community-card module cannot be packaged cleanly without PROD even though they are conceptually separate modules. The sync tool now fails explicitly for that unsupported module combination rather than pretending the dependency does not exist.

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

Status: complete for the current module inventory.

### Slice 2 — capability-aware config synchronization

Status: implemented for current generated consumers.

### Slice 3 — profile validation

Status: implemented at the dependency/profile layer.

- added `foundation`, `mle-testing`, and `mle-production` profiles;
- added transitive dependency resolution;
- added path validation and cycle/unknown-module rejection;
- wired profile validation into config CI;
- profile output can already feed config sync through `--format csv`.

Packaging itself remains a later slice.

### Slice 4 — neutral canonical assets

Next.

Remove implicit PROD ownership of assets consumed by other modules.

### Slice 5 — backend league data namespaces

Move backend snapshots behind an explicit league selection/data adapter without changing public API contracts unnecessarily.

### Slice 6 — profile-aware CI and packaging

CI should validate declared profiles rather than hardcoded module presence. Packaging should be able to emit a clean tree containing only the selected foundation + modules + league implementation.

## Definition of modularized

The repository is modular enough for V1 when we can take a clean checkout and produce at least two valid distributions without manual file surgery:

1. a minimal foundation profile; and
2. an MLE testing profile containing the desired MLE modules.

Removing an optional module from a profile must not break unrelated configuration sync, CI, or runtime builds. Missing required dependencies must produce an explicit validation error.
