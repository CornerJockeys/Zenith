# TM League Setup modularization

## Goal

TM League Setup is a reusable Trackmania league foundation assembled from explicit modules and league implementations. A league should not need to carry every bot, plugin, overlay, development tool, or runtime artifact just because those systems coexist in the source repository.

This is not an MLE-decentering pass. MLE remains a valid implementation under `config/leagues/MLE/`, `bot/MLE/`, and the MLE backend data namespace. Modularization defines dependency direction, optionality, packaging, and distribution boundaries.

## Module registry

`config/module-registry.json` is the enforced module graph. Module classes currently include foundation, optional features, development tooling, and runtime data.

Core rules:

1. Foundation code cannot depend on optional modules.
2. Optional modules may depend only on explicitly declared dependencies.
3. One optional module cannot silently own canonical configuration/assets for another.
4. League-specific behavior stays in league configuration, adapters, league-scoped bots, or league data namespaces.
5. Generated consumer output is not canonical source.
6. Unselected modules must not be required by sync, CI, or packaging.
7. Profiles resolve dependencies additively and fail closed.
8. Development/private/runtime material is included only when a profile explicitly selects it.

The minimal foundation is intentionally small: `foundation.league-config` provides the registry/profile/config tooling. `backend.api` is optional because a league can consume configuration or plugins without deploying the backend.

## League configuration and assets

Canonical league configuration lives under:

```text
config/leagues/<LEAGUE_ID>/
```

Canonical shared presentation assets also live with the league implementation:

```text
config/leagues/<LEAGUE_ID>/assets/teams/
```

PROD and Community-card copies are generated from that neutral source. Community no longer depends on PROD merely to obtain team logos.

`scripts/sync-league-config.mjs` is module-aware:

```bash
node scripts/sync-league-config.mjs \
  --league MLE \
  --modules plugin.prod,overlay.obs,plugin.ops \
  --check
```

When `--modules` is omitted, the full source-repository compatibility behavior remains available. When modules are explicit, only required config, validation, and consumer outputs are used.

## Backend league data

Backend snapshots are explicitly namespaced:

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

`backend/api/src/league-data.js` is the source-repository adapter boundary. Reusable API code consumes that adapter rather than importing implicit global snapshots. Root-level snapshot copies remain temporarily for external updater compatibility but are not part of profile package output.

Packaged backend modules receive a package-local adapter generated for the profile's selected league, so package output does not depend on the source repository's active league.

## Named profiles

Profiles live under `config/profiles/`.

Current profiles:

- `foundation` — league-neutral module/config/profile tooling only;
- `mle-testing` — active MLE modules plus Nadeo development tooling;
- `mle-production` — active MLE modules without development/reference/runtime material.

Resolve a profile with:

```bash
node scripts/resolve-module-profile.mjs \
  --profile mle-testing \
  --check-paths
```

The resolver rejects unknown modules, detects dependency cycles, resolves transitive dependencies, validates selected paths, and can emit the resolved module list for other tooling.

## Profile packaging

`scripts/package-profile.mjs` creates a clean distribution tree from a named profile:

```bash
node scripts/package-profile.mjs \
  --profile mle-testing \
  --out dist/profiles/mle-testing
```

The packager:

- resolves transitive module dependencies;
- copies only declared module paths;
- copies only the selected league implementation;
- copies only the selected league's backend snapshot namespace;
- generates the packaged backend league adapter;
- prunes unrelated league-owned PROD and Community assets;
- runs league config synchronization inside the staged package;
- emits `TMLEAGUESETUP-PACKAGE.json` with the resolved profile/module manifest;
- fails when required module paths, league config, or backend data are missing.

Generated package trees live under `dist/` and are ignored by Git.

## CI

CI validates both the source repository and actual distribution output.

Profile-aware checks include:

- every declared profile resolves and its module paths exist;
- retired bot layouts are rejected without hardcoding a required MLE bot set into generic CI;
- the minimal foundation package contains no MLE implementation, backend, bots, PROD, reference archive, or runtime data;
- the MLE testing package contains the selected MLE modules and Nadeo tooling but no reference/runtime material;
- the MLE production package excludes development tooling, reference material, and runtime output;
- packaged backend JavaScript and synchronized league config remain valid.

## Implementation status

### Slice 1 — explicit module registry

Complete.

### Slice 2 — capability-aware config synchronization

Complete for current generated consumers.

### Slice 3 — named profile validation

Complete.

### Slice 4 — neutral canonical assets

Complete. Shared team logos are league-owned canonical assets rather than PROD-owned source material.

### Slice 5 — backend league data namespaces

Complete for the API/package boundary. Root snapshot compatibility copies remain temporarily until external updater jobs are migrated.

### Slice 6 — profile-aware CI and packaging

Implemented. CI builds and validates clean foundation, MLE testing, and MLE production distributions.

## V1 definition of modularized

The V1 modularization target is met when a clean checkout can produce valid distributions without manual file surgery and removing an optional module from a profile does not break unrelated systems.

Required proof:

1. a league-neutral minimal `foundation` package;
2. an `mle-testing` package containing the desired MLE modules;
3. an `mle-production` package that excludes development/reference/runtime material;
4. explicit errors for missing dependencies or package inputs;
5. no unselected league implementation leaking into package output.

After those package checks are green, further work is refinement rather than a blocker for moving to the next project priority.
