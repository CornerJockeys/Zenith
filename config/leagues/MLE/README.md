# MLE league configuration

This directory contains the canonical static Minor League Esports Trackmania configuration for TM League Setup.

It intentionally does not duplicate generated MLE data from `backend/data/`. In particular, roster data, player data, map data, Trackmania club IDs, formatted club tags, and records remain owned by their external-data pipelines.

Current files:

- `league.json` — league identity, shared presentation/demo defaults, scrim queue and eligibility policy, integration selection, and configured leaderboard views.
- `teams.json` — franchise presentation themes and logo filenames.
- `divisions.json` — division names, aliases, ordering, and presentation colors.
- `branding.json` — league logo and shared brand presentation colors.

The `scrims` block in `league.json` defines queueable divisions, queue size, maps per scrim, optional Casual queue behavior, and MLE eligibility policy. The current MLE TM policy awards **3 points per valid scrim** and requires **30 points** for eligibility. The `leaderboards` block defines OPS leaderboard view order and combined views such as MLE's `CL/ML` and `ALL`. Reusable bot/OPS source should consume these generated rules rather than hardcode MLE division names or eligibility values.

PROD, the OBS overlay, OPS, and the league bot consume this configuration through generated runtime artifacts. After editing any file in this directory, run from the repository root:

```bash
node scripts/sync-league-config.mjs --league MLE
```

That command updates:

- `prod-plugin/data/leagues/MLE/*.json`
- `obs-overlay/js/league-config.generated.js`
- `bot/league/src/generated/league-config.generated.ts`
- `bot/league/src/generated/scrim-rules.generated.ts`
- `bot/league/src/generated/league-integration.generated.ts`
- `ops-plugin/data/league-config.generated.json`
- `shared/community-card/assets/teams/MLE/<team>/logo.png`

The community-card logo copies are generated from `prod-plugin/assets/teams/MLE/` using each team's configured `logoFile` value. Card rendering therefore stays local and does not fetch branding from another repository at runtime.

Do not edit generated copies directly. Use this directory for league-specific static values and the namespaced PROD assets for the source team-logo files.

To verify synchronization without changing files:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

Externally sourced MLE data remains outside this directory even when a consumer also uses this static configuration.
