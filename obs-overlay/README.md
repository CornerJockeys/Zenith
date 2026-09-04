# TM League PROD OBS Overlay

This package is the generic broadcast-rendering prototype used by TM League Setup. The active league configuration currently supplies MLE presentation data.

The Openplanet PROD plugin remains responsible for Trackmania-facing data, recorder behavior, and eventual bridge/control messages. This package is responsible only for presentation.

## League configuration

The overlay does not maintain its own league franchise/division palette. Canonical presentation data for the current MLE implementation lives under:

```text
config/leagues/MLE/
```

After editing that configuration, run from the repository root:

```bash
node scripts/sync-league-config.mjs --league MLE
```

The sync script regenerates `js/league-config.generated.js`. This generated JavaScript payload is used instead of a runtime JSON fetch so `index.html` and `control.html` continue to work when opened as local files and when used as local OBS browser sources.

Do not edit `js/league-config.generated.js` by hand. CI checks it for drift against the canonical league JSON.

## Runtime interface

The browser prototype exposes generic integration names:

- `window.TM_LEAGUE_TEAMS`
- `window.TM_LEAGUE_DIVISIONS`
- `window.TM_LEAGUE_DEMO_STATE`
- `window.tmLeagueCloneState`
- `window.TMLeagueOverlay`
- `window.TMLeagueControl`
- `tm-league-action` `postMessage` messages
- `tm-league-state-changed` state-change events

These are presentation-layer interfaces and do not encode the identity of the configured league.

## First milestone

- Fixed 1920x1080 broadcast canvas
- Larger match banner with angular cuts only at the two outer ends
- Team panels connect flush into the rectangular map-score core
- Round-win pips sit below the main colored banner instead of inside it
- Compact WR panel stacked above the live ranking on the left side
- Live ranking using league-configured franchise colors and racing stripes after the timing column
- Cyan camera/spectated outline with a camera icon instead of `CAM`
- Team-color vs Red/Blue display mode
- Freeform match labels for regular season and playoff rounds (`M7`, `Quarterfinal`, `Semifinal`, `Grand Final`, etc.)
- Simulated match/ranking data
- Named operator actions that can later map to Stream Deck / Bitfocus Companion / OBS controls
- Optional team wordmark PNG slots

## Files

- `index.html` — transparent OBS browser-source renderer
- `control.html` — local operator/development preview
- `js/league-config.generated.js` — generated browser-safe copy of the canonical league configuration
- `js/state.js` — adapts league configuration into the simulated overlay state
- `js/overlay.js` — renderer and action dispatcher
- `js/control.js` — preview control surface
- `css/overlay.css` — 1920x1080 broadcast layout
- `css/control.css` — preview/control UI

## Preview

Open `control.html` in a normal browser. It embeds `index.html` and exposes named actions such as:

- `TOGGLE_COLOR_MODE`
- `TOGGLE_WIDGET`
- `SET_MATCH_LABEL`
- `SCORE_DELTA`
- `ROUND_DELTA`
- `SWAP_TEAMS`
- `NEXT_SPECTATED`
- `TOGGLE_RESPAWN`
- `SHUFFLE_RANKING`
- `NEXT_MAP`

The control page is intentionally a prototype. It uses `postMessage` to the embedded overlay and is not yet the final network/Stream Deck bridge.

## OBS

For visual testing, add `index.html` as a local Browser Source and set the browser-source size to **1920 x 1080**. The page background is transparent.

The production renderer intentionally assumes a 1080p broadcast canvas. OBS can scale the complete source when needed; individual widgets do not reflow independently.

## Assets

The current MLE configuration references bundled logos in `../prod-plugin/assets/teams/MLE/`. Team logo filenames and the asset namespace are supplied by canonical league configuration instead of a hardcoded OBS table.

Before production use, higher-resolution league-specific team logos and team-name/wordmark PNGs can live under league namespaces in `obs-overlay/assets/`. Wordmark support remains an optional presentation layer and is not yet part of canonical league configuration.

Suggested structure:

```text
obs-overlay/assets/
├── teams/
│   └── MLE/
│       ├── Dodgers.png
│       ├── Flames.png
│       └── ...
└── wordmarks/
    └── MLE/
        ├── Dodgers.png
        ├── Flames.png
        └── ...
```

Additional leagues can use sibling folders alongside `MLE/`. Use transparent PNGs with enough source resolution for a 1920x1080 broadcast.

## Color modes

`team` uses the team palette supplied by the active league configuration.

`redBlue` maps the current Team A to broadcast blue and Team B to broadcast red, including the live-ranking rows. The demo controls also remap simulated ranking players when a team selection changes so the color-mode preview remains accurate for every configured pairing.

This is deliberately a presentation setting; it does not redefine Trackmania's factual `TeamNum` values in the recorder.

## Next integration step

Replace simulated state with a small local bridge fed by the PROD plugin. The browser renderer should continue to receive the same state/action concepts so visual code remains independent of Openplanet and recorder internals.
