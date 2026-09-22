# TM League Setup modularization

## Goal

TM League Setup is the reusable Trackmania league foundation inherited by Zenith. The framework is assembled from explicit modules and league implementations so a league does not need to carry every bot, plugin, overlay, development tool, or runtime artifact simply because those systems coexist in the source tree.

In this repository, **Zenith** is the production league implementation. Reusable foundation code should remain league-agnostic; Zenith-specific identity, rules, assets, and integrations belong behind league configuration/adapters.

## Module registry

`config/module-registry.json` is the enforced module graph.

Core rules:

1. Foundation code cannot depend on optional modules.
2. Optional modules may depend only on explicitly declared dependencies.
3. One optional module cannot silently own canonical configuration/assets for another.
4. League-specific behavior stays in league configuration, adapters, league-scoped bots, or league data namespaces.
5. Generated consumer output is not canonical source.
6. Unselected modules must not be required by sync, CI, or packaging.
7. Profiles resolve dependencies additively and fail closed.
8. Development/private/runtime material is included only when a profile explicitly selects it.

The minimal foundation remains `foundation.league-config`; `backend.api` and all bots/plugins/overlays are optional modules.

## League configuration and assets

Canonical Zenith configuration lives under:

```text
config/leagues/Zenith/
```

League-owned presentation assets, once defined, belong beneath that canonical namespace rather than in a consumer-owned folder.

`scripts/sync-league-config.mjs` is module-aware. For the current bootstrap state, foundation sync can be checked with:

```bash
node scripts/sync-league-config.mjs \
  --league Zenith \
  --modules foundation.league-config \
  --check
```

Do not enable a consumer merely to satisfy synchronization. If Zenith has not defined the inputs that consumer needs, leave the module out of the active profile.

## Backend league data

Backend snapshots are explicitly namespaced:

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

`backend/api/src/league-data.js` is the source-repository adapter boundary. The initial Zenith snapshots are deliberately empty until authoritative Zenith sources are connected.

Packaged backend modules receive the selected league namespace and do not depend on a different league's snapshots.

## Named profiles

Profiles live under `config/profiles/`.

Current profiles:

- `foundation` — league-neutral module/config/profile tooling only.
- `zenith-bootstrap` — minimal Zenith league identity/config boundary.
- `zenith-production` — Zenith foundation, backend API, and shared room-provisioning support.
- `zenith-testing` — production modules plus Nadeo development tooling.

Competition-specific bots/plugins/overlays remain outside active Zenith profiles until their canonical rules/assets are defined.

Resolve a profile with:

```bash
node scripts/resolve-module-profile.mjs \
  --profile zenith-production \
  --check-paths
```

## Profile packaging

`scripts/package-profile.mjs` creates a clean distribution tree from a named profile:

```bash
node scripts/package-profile.mjs \
  --profile zenith-production \
  --out dist/profiles/zenith-production
```

The packager resolves transitive dependencies, copies selected module paths and the selected league implementation, includes only that league's backend namespace, generates the package-local backend adapter, runs module-aware config synchronization, and emits `TMLEAGUESETUP-PACKAGE.json`.

`TMLEAGUESETUP-PACKAGE.json` retains the inherited framework name because it identifies the reusable packaging contract rather than a league identity.

## CI

CI validates source and distribution boundaries, including:

- Zenith active-league selection.
- Zenith canonical configuration drift.
- generic-internals boundaries.
- backend namespace and API smoke/readiness checks.
- `foundation`, `zenith-production`, and `zenith-testing` package composition.
- absence of unselected league/module leakage in package output.

## V1 modularization definition

The modularization target remains: a clean checkout can produce valid profile distributions without manual file surgery, and removing an optional module from a profile does not break unrelated systems.

For Zenith specifically, the next step is not broader modularization. It is progressively commissioning Zenith-owned modules as real league decisions are made: teams/divisions, season structure, presentation, scrim policy, room policy, and integrations.
