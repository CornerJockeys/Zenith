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

These files are the hand-edited source of truth for stable league identity, presentation, branding, team themes, division presentation, and league-specific defaults.

Generated or externally synchronized data does **not** belong here. Rosters, player identities, map snapshots, Trackmania club IDs/tag formatting, records, and similar imported data should remain in their existing generated data layer and keep their source metadata.

## Consumer synchronization

Some runtimes cannot read the repository-level configuration directly:

- Openplanet plugins must package their runtime data inside the plugin.
- The OBS overlay is intentionally usable as local files without requiring a web server or runtime JSON fetch.
- The scrim bot compiles its eligibility-card presentation data into the TypeScript build.
- Community-card team logos are copied into the shared card asset tree so card rendering does not depend on GitHub or PROD at runtime.

After changing a league configuration, run:

```bash
node scripts/sync-league-config.mjs --league MLE
```

For MLE this produces:

```text
config/leagues/MLE/*.json
        │
        ├──> prod-plugin/data/leagues/MLE/*.json
        │      packaged for offline Openplanet use
        │
        ├──> obs-overlay/js/league-config.generated.js
        │      local-file-safe OBS payload
        │
        ├──> bot/scrims/src/generated/league-config.generated.ts
        │      compile-time bot/card payload
        │
        └──> shared/community-card/assets/teams/MLE/<team>/logo.png
               local eligibility-card logo copies
```

The generated consumer files should **not** be edited by hand.

To verify that committed outputs match the canonical configuration and source logos, run:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

CI runs the same drift check when league configuration, source team logos, or generated outputs change.

Application code should consume these synchronized artifacts through its league-config adapter rather than embedding individual league names, colors, logos, divisions, or defaults directly in source.
