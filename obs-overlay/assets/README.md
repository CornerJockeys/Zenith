# OBS Overlay Assets

Production replacements go here, namespaced by league.

```text
assets/
├── teams/
│   └── MLE/       # high-resolution transparent MLE franchise logos
└── wordmarks/
    └── MLE/       # transparent MLE team-name PNGs / wordmarks
```

The initial renderer temporarily references `prod-plugin/assets/teams/MLE/` so the layout works before the new artwork is ready.

When new assets are added, update each team's `logo` and `wordmark` paths in `../js/state.js`. Future leagues should use sibling folders rather than mixing assets directly under `teams/` or `wordmarks/`.

Keep transparent padding consistent between teams so logos and wordmarks do not visually jump between matchups.
