# League configuration

`config/leagues/` contains static, league-specific configuration and canonical presentation assets that should not be hardcoded into reusable application code.

Each league owns a namespace beneath this directory. For example:

```text
config/leagues/
└── MLE/
    ├── league.json
    ├── teams.json
    ├── divisions.json
    ├── branding.json
    └── assets/
        └── teams/
```

These files and assets are the hand-edited source of truth for stable league identity, presentation, branding, team themes, division presentation, league-specific defaults, scrim rules, and integration policy.

Generated or externally synchronized data does **not** belong here. Rosters, player identities, map snapshots, Trackmania club IDs/tag formatting, records, and similar imported data should remain in their generated data layer and keep their source metadata.

Team logos shared across optional consumers belong under `config/leagues/<LEAGUE_ID>/assets/teams/`. Consumer-owned copies such as PROD plugin assets and Community-card logos are generated from this neutral source; one optional module must not be the canonical asset source for another optional module.

## Consumer synchronization

Some runtimes cannot read repository-level configuration directly. The sync command therefore requires an explicit league ID:

```bash
node scripts/sync-league-config.mjs --league MLE
```

For MLE this produces or verifies selected consumer outputs such as:

```text
config/leagues/MLE/
        │
        ├──> prod-plugin/data/active-league.json
        ├──> prod-plugin/data/leagues/MLE/*.json
        ├──> prod-plugin/assets/teams/MLE/*.png
        ├──> obs-overlay/js/league-config.generated.js
        ├──> bot/MLE/scrim/src/generated/league-config.generated.ts
        ├──> bot/MLE/scrim/src/generated/scrim-rules.generated.ts
        ├──> bot/MLE/scrim/src/generated/league-integration.generated.ts
        ├──> ops-plugin/data/league-config.generated.json
        └──> shared/community-card/assets/teams/MLE/<team>/logo.png
```

The bot destination is derived from the selected league ID, so another league naturally targets `bot/<LEAGUE_ID>/scrim/src/generated/`.

Module-aware sync allows optional consumers to be verified independently. For example, Community-card team assets can now be synchronized without installing or selecting PROD:

```bash
node scripts/sync-league-config.mjs \
  --league MLE \
  --modules shared.community-card \
  --check
```

Generated consumer files should **not** be edited by hand. To verify the current full-consumer repository without changing files:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

CI runs drift checks against canonical league configuration/assets and generated outputs. Application code should consume synchronized artifacts through configuration/adapters rather than embedding individual league names, colors, logos, divisions, maps, providers, or defaults directly in reusable source.
