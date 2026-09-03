# PROD External Overlay Folder

This directory documents the user-editable presentation folder that MLE TM PROD creates in Openplanet plugin storage at runtime. It is a template only; production overrides should not be edited inside the packaged `.op` plugin.

Use `Plugins > MLE TM PROD - Open Overlay Folder` or the operator/test panel to open the live folder.

Expected runtime structure:

```text
Overlay/
├── MLE/
│   └── README.txt
├── themes/
│   └── MLE/
│       └── theme.json
├── teams/
│   └── MLE/
│       ├── Dodgers.png
│       ├── Flames.png
│       ├── Hive.png
│       ├── Hurricanes.png
│       ├── Jets.png
│       ├── Sabres.png
│       ├── Spectre.png
│       └── Wizards.png
└── branding/
    └── MLE/
        └── MLETM.png
```

MLE assets are intentionally namespaced under `MLE/` so other league implementations can use sibling folders later. Missing or invalid override assets fall back to bundled PROD assets. Use the plugin's safe reload control after editing files.
