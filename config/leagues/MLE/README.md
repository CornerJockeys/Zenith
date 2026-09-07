# MLE league configuration

This directory contains the canonical static Minor League Esports Trackmania configuration for TM League Setup.

It intentionally does not duplicate generated MLE data from `backend/data/`. Roster data, player data, map data, Trackmania club IDs, formatted club tags, and records remain owned by their external-data pipelines.

Current files:

- `league.json` — league identity, current season, shared presentation/demo defaults, scrim queue and eligibility policy, integration selection, and configured leaderboard views.
- `teams.json` — franchise presentation themes and logo filenames.
- `divisions.json` — division names, aliases, ordering, and presentation colors.
- `branding.json` — league logo and shared brand presentation colors.

The `season.current` value in `league.json` is the current MLE Trackmania season identifier used as the default season stamp for player cards. Player-specific season-entry history belongs with externally sourced player data instead of static league configuration. A player record in `backend/data/leagues/MLE/players.json` may provide `seasonEntry` (for example `"S1"`); when present, the MLE community-card adapter uses that tracked value instead of the current-season fallback. This lets the player pipeline preserve which season stamp each player has earned without hardcoding season history into the renderer.

The `scrims` block defines queueable divisions, queue size, maps per scrim, optional Casual queue behavior, and MLE eligibility policy. The current MLE Trackmania policy awards **3 points per valid scrim** and requires **30 points** for eligibility, which is 10 valid scrims.

After editing any file in this directory, run from the repository root:

```bash
node scripts/sync-league-config.mjs --league MLE
```

That command updates:

- `prod-plugin/data/leagues/MLE/*.json`
- `obs-overlay/js/league-config.generated.js`
- `bot/MLE/scrim/src/generated/league-config.generated.ts`
- `bot/MLE/scrim/src/generated/scrim-rules.generated.ts`
- `bot/MLE/scrim/src/generated/league-integration.generated.ts`
- `ops-plugin/data/league-config.generated.json`
- `shared/community-card/assets/teams/MLE/<team>/logo.png`

Do not edit generated copies directly. To verify synchronization without changing files:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

Externally sourced MLE data remains outside this directory even when a consumer also uses this static configuration.
