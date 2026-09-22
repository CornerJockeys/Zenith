# League configuration

`config/leagues/` contains static, league-specific configuration and canonical presentation assets that should not be hardcoded into reusable application code.

Zenith is the production league in this repository:

```text
config/leagues/
└── Zenith/
    ├── league.json
    ├── teams.json
    ├── divisions.json
    ├── branding.json
    └── README.md
```

These files are the hand-edited source of truth for Zenith's stable league identity and any league-specific rules or presentation settings that are deliberately adopted later.

Generated or externally synchronized data does **not** belong here. Rosters, player identities, map snapshots, Trackmania club IDs/tag formatting, records, and similar imported data belong under the generated backend/runtime data layer and should retain source metadata.

## Consumer synchronization

The sync command always requires an explicit league ID and can target only the modules currently configured for Zenith:

```bash
node scripts/sync-league-config.mjs --league Zenith --modules foundation.league-config --check
```

The active production and testing profiles are:

```text
config/profiles/zenith-production.json
config/profiles/zenith-testing.json
```

Resolve a profile when a consumer needs the exact enabled module set:

```bash
node scripts/resolve-module-profile.mjs --profile zenith-production --format csv
```

Do not copy configuration from another league merely to satisfy a module. If Zenith has not yet defined the teams, divisions, scrim policy, integrations, leaderboards, season rules, or presentation assets required by a module, keep that module out of the active profile until those inputs are defined.

Generated consumer files should not be edited by hand once a module is commissioned. Reusable application code should consume league configuration through configuration/adapters rather than embedding league-specific names, colors, logos, divisions, maps, providers, or defaults.
