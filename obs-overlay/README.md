# TM League PROD OBS Overlay

This package is the league-agnostic browser-source presentation layer used by the TM League PROD workflow. Zenith is the production league in this repository.

Zenith's competition presentation data is intentionally incomplete, so the OBS overlay is not part of the active Zenith production profile yet. Do not seed it with MLE teams, colors, maps, or demo fixtures merely to make the preview look populated.

## League configuration

Canonical league presentation data lives under:

```text
config/leagues/Zenith/
```

When the OBS module is commissioned, `scripts/sync-league-config.mjs` generates `js/league-config.generated.js` from canonical league configuration. The generated JavaScript payload lets `index.html` and `control.html` work as local files and OBS browser sources without a runtime JSON fetch.

Do not edit `js/league-config.generated.js` by hand once the module is commissioned.

## Runtime interface

The browser prototype exposes neutral integration names:

- `window.TM_LEAGUE_TEAMS`
- `window.TM_LEAGUE_DIVISIONS`
- `window.TM_LEAGUE_DEMO_STATE`
- `window.tmLeagueCloneState`
- `window.TMLeagueOverlay`
- `window.TMLeagueControl`
- `tm-league-action` messages
- `tm-league-state-changed` events

These interfaces do not encode the configured league identity.

## Files

- `index.html` — transparent OBS browser-source renderer.
- `control.html` — local operator/development preview.
- `js/league-config.generated.js` — generated browser-safe league configuration.
- `js/state.js` — state adapter.
- `js/overlay.js` — renderer and action dispatcher.
- `js/control.js` — preview control surface.
- `css/overlay.css` — 1920x1080 broadcast layout.
- `css/control.css` — preview/control UI.

## OBS

For visual testing, add `index.html` as a local Browser Source at **1920 x 1080**. OBS may scale the complete source when needed; widgets do not independently reflow.

## Assets

League-specific production artwork belongs under league namespaces:

```text
obs-overlay/assets/
├── teams/<LEAGUE_ID>/
└── wordmarks/<LEAGUE_ID>/
```

Zenith artwork should be added only after the relevant teams/branding are defined. Use transparent source images with consistent padding and enough resolution for a 1080p broadcast canvas.

## Next integration step

Replace simulated state with the local bridge fed by the PROD plugin while keeping the browser renderer independent of Openplanet and recorder internals.
