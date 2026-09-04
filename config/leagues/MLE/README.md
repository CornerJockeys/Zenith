# MLE league configuration

This directory contains the canonical static Minor League Esports Trackmania configuration for TM League Setup.

It intentionally does not duplicate generated MLE data from `backend/data/`. In particular, roster data, player data, map data, Trackmania club IDs, formatted club tags, and records remain owned by their external-data pipelines.

Current files:

- `league.json` — league identity and shared presentation/demo defaults.
- `teams.json` — franchise presentation themes and logo filenames.
- `divisions.json` — division names, aliases, ordering, and presentation colors.
- `branding.json` — league logo and shared brand presentation colors.

PROD and the OBS overlay consume this configuration through generated runtime artifacts. After editing any file in this directory, run from the repository root:

```bash
node scripts/sync-league-config.mjs --league MLE
```

That command updates:

- `prod-plugin/data/leagues/MLE/*.json`
- `obs-overlay/js/league-config.generated.js`

Do not edit those generated copies directly. Use this directory as the source of truth.

To verify synchronization without changing files:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

Other consumers, including the eligibility-card path, can migrate to the same canonical configuration independently without moving externally sourced MLE data into this directory.
