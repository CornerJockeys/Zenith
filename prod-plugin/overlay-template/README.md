# PROD External Overlay Folder

This directory documents the user-editable presentation folder that TM League PROD creates in Openplanet plugin storage. It is a template only; production overrides should not be edited inside the packaged `.op` plugin.

Use `Plugins > TM League PROD - Open Overlay Folder` or the operator/test panel to open the live folder.

Expected league-neutral runtime structure:

```text
Overlay/
├── themes/
│   └── <LEAGUE_ID>/
│       └── theme.json
├── teams/
│   └── <LEAGUE_ID>/
│       └── <Team>.png
└── branding/
    └── <LEAGUE_ID>/
        └── <BrandAsset>.png
```

League assets are intentionally namespaced by league ID. Missing or invalid override assets fall back to bundled PROD assets. Use the plugin's safe reload control after editing files.
