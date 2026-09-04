# PROD External Overlay Folder

This directory documents the user-editable presentation folder that TM League PROD creates in Openplanet plugin storage at runtime. It is a template only; production overrides should not be edited inside the packaged `.op` plugin.

Use `Plugins > TM League PROD - Open Overlay Folder` or the operator/test panel to open the live folder.

Expected runtime structure for the current MLE configuration:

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

League assets are intentionally namespaced by league ID so other implementations can use sibling folders. Missing or invalid override assets fall back to bundled PROD assets. Use the plugin's safe reload control after editing files.
