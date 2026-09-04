# League configuration

`config/leagues/` contains static, league-specific configuration that should not be hardcoded into application code.

Each league owns a namespace beneath this directory. For example:

```text
config/leagues/
└── MLE/
    ├── league.json
    ├── teams.json
    ├── divisions.json
    └── branding.json
```

These files are the hand-edited source of truth for stable league identity, presentation, branding, team themes, division presentation, league-specific defaults, scrim rules, and integration policy.

Generated or externally synchronized data does **not** belong here. Rosters, player identities, map snapshots, Trackmania club IDs/tag formatting, records, and similar imported data should remain in their existing generated data layer and keep their source metadata.

## Consumer synchronization

Some runtimes cannot read the repository-level configuration directly:

- Openplanet plugins must package their runtime data inside the plugin.
- The OBS overlay is intentionally usable as local files without requiring a web server or runtime JSON fetch.
- The scrim bot compiles league presentation, scrim policy, and integration defaults into its TypeScript build.
- Community-card team logos are copied into the shared card asset tree so card rendering does not depend on GitHub or PROD at runtime.

The sync command always requires an explicit league ID. For example:

```bash
node scripts/sync-league-config.mjs --league MLE
```

For MLE this produces:

```text
config/leagues/MLE/*.json
        │
        ├──> prod-plugin/data/active-league.json
        │      packaged active-league selector for PROD
        │
        ├──> prod-plugin/data/leagues/MLE/*.json
        │      packaged league configuration for offline Openplanet use
        │
        ├──> obs-overlay/js/league-config.generated.js
        │      local-file-safe OBS presentation payload
        │
        ├──> bot/scrims/src/generated/league-config.generated.ts
        │      compile-time bot/card presentation payload
        │
        ├──> bot/scrims/src/generated/scrim-rules.generated.ts
        │      compile-time scrim policy
        │
        ├──> bot/scrims/src/generated/league-integration.generated.ts
        │      compile-time league integration defaults
        │
        ├──> ops-plugin/data/league-config.generated.json
        │      packaged OPS division/leaderboard policy
        │
        └──> shared/community-card/assets/teams/MLE/<team>/logo.png
               local eligibility-card logo copies
```

The generated consumer files should **not** be edited by hand. `prod-plugin/data/active-league.json` is also generated: changing the PROD build's active league should happen by syncing another league ID rather than editing AngelScript source.

Environment variables can override the generated bot integration provider/mode for a deployment, but the default provider belongs to the active league configuration rather than generic bot source.

To verify that committed outputs match the canonical configuration and source logos, run:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

CI resolves the packaged active league and runs the same drift check when league configuration, source team logos, or generated outputs change. It also verifies that the sync script refuses to run without an explicit `--league <id>` target.

Application code should consume these synchronized artifacts through its league-config adapter rather than embedding individual league names, colors, logos, divisions, maps, providers, or defaults directly in source.
