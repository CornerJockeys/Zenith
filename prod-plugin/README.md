# TM League PROD Plugin

Production-focused Trackmania league plugin for broadcast presentation, operator controls, recorder workflows, and access-gated advanced statistics.

The reusable plugin remains league-agnostic. Zenith is the production league for this repository, but its competition presentation inputs are intentionally incomplete and `plugin.prod` is not part of the active Zenith production profile yet.

## League configuration

Canonical Zenith presentation configuration lives under:

```text
config/leagues/Zenith/
```

Packaged runtime copies live under:

```text
prod-plugin/data/leagues/Zenith/
```

Those copies are generated/derived surfaces and should not become a second source of truth. Once Zenith defines the teams, divisions, branding assets, season/presentation defaults, and any other PROD-required inputs, commission the module through the profile and synchronize it from canonical config.

## Current behavior

- `LeagueConfig.as` loads league identity, division metadata, branding, and presentation defaults from packaged JSON.
- `TeamTheme.as` materializes team colors, club tags, and logo paths from `teams.json`.
- Operator team/division cycling is driven by loaded configuration rather than hardcoded league lists.
- External overlay overrides are namespaced by league ID.
- Advanced statistics remain fail-closed until the whitelist check explicitly grants access.

## Developer / simulation testing

The presentation shell is intentionally usable without an online room.

- `MLFeedRaceData` and `MLHook` are optional dependencies.
- If live telemetry is unavailable, PROD stays in simulation mode instead of failing to load.
- Broadcast HUD rendering and Openplanet operator/test controls remain separate.
- Setup Mode unlocks broadcast widgets for drag/resize; Live Mode locks them.

Zenith-specific team matchups, logos, division palettes, and production presentation defaults should not be invented in simulation fixtures and promoted to canonical config. Add them only when Zenith has explicitly defined them.

## Runtime override structure

PROD creates a user-editable `Overlay/` directory in plugin storage. League-owned overrides use the active league ID:

```text
Overlay/
├── themes/<LEAGUE_ID>/theme.json
├── teams/<LEAGUE_ID>/<Team>.png
└── branding/<LEAGUE_ID>/<BrandAsset>.png
```

Missing or invalid overrides fall back to packaged configuration/assets. Use the plugin's safe reload controls after changing files.

## Structure

- `data/leagues/Zenith/` — current packaged Zenith league-config surface.
- `src/Main.as` — lifecycle, interface rendering, operator menu, and hotkeys.
- `src/Core/LeagueConfig.as` — packaged league-config loader.
- `src/Core/ProdState.as` — shared runtime initialization and validation.
- `src/Core/TeamTheme.as` — team-theme materialization.
- `src/Core/OverlayTheme.as` — override loader/template generation.
- `src/Core/LayoutState.as` — persistent Setup/Live widget layout.
- `src/Core/MatchState.as` — match presentation state.
- `src/Core/LiveRankingState.as` — ranking and animation state.
- `src/Core/RecordsState.as` — record state.
- `src/Core/LiveDataSource.as` — optional MLFeed adapter.
- `src/Access/ProdWhitelist.as` — advanced-stat authorization boundary.
- `src/UI/` — broadcast and operator interfaces.
