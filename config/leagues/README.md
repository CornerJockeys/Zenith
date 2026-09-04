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

These files are intended for stable league identity, presentation, branding, team themes, division presentation, and league-specific defaults.

Generated or externally synchronized data does **not** belong here. Rosters, player identities, map snapshots, Trackmania club IDs/tag formatting, records, and similar imported data should remain in their existing generated data layer and keep their source metadata.

Application code should eventually consume this configuration through a shared league-config loader rather than embedding individual league names, colors, logos, divisions, or defaults directly in source.
