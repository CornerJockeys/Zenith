# TM League PROD Plugin

Production-focused Trackmania league plugin for broadcast presentation, operator controls, recorder workflows, and access-gated advanced statistics.

The current configured league is MLE, but PROD's product identity and runtime structure are intended to remain league-agnostic.

## Current focus

1. Broadcast overlay and operator controls.
2. PROD whitelist gating for advanced statistics.
3. Production-safe customization without modifying match logic.

## League configuration

The current MLE presentation configuration is authored once under `config/leagues/MLE/` at the repository root.

PROD cannot read repository-level files after it is packaged as an Openplanet plugin, so synchronized copies are committed under:

```text
prod-plugin/data/leagues/MLE/
├── league.json
├── teams.json
├── divisions.json
└── branding.json
```

After editing the canonical MLE configuration, run from the repository root:

```bash
node scripts/sync-league-config.mjs --league MLE
```

Do not edit `prod-plugin/data/leagues/MLE/` directly. CI checks that these packaged copies stay synchronized with `config/leagues/MLE/`.

At runtime:

- `LeagueConfig.as` loads league identity, division metadata, branding, and presentation defaults from packaged JSON.
- `TeamTheme.as` materializes team colors, club tags, and logo paths from `teams.json`.
- Operator team/division cycling is driven by loaded configuration instead of hardcoded league lists.
- The external overlay override template is generated from the loaded league configuration.

## Developer / simulation testing

The presentation shell is intentionally usable without an online room.

- `MLFeedRaceData` and `MLHook` are optional dependencies.
- If live telemetry is unavailable, PROD stays in simulation mode instead of failing to load.
- The actual broadcast HUD renders through `RenderInterface()`.
- Operator/test controls render separately through the Openplanet overlay.
- `Plugins > TM League PROD - Test Controls` provides an explicit way to confirm the plugin loaded from the main menu or local play.
- Turning on live MLFeed while no supported playground is active falls back to simulation safely.

This separation is deliberate so graphics/layout/theme work can be tested in Developer mode without requiring an online match room.

## Match banner

- Movable/resizable top match banner.
- Team primary/secondary colors sourced from league configuration.
- Team map score.
- Five round-win indicators per team.
- Division / match / map metadata rail.
- Transparent team-logo loader with local override support and bundled fallback paths.

The current MLE simulation matchup is defined in `config/leagues/MLE/league.json`; map/score/time simulation values remain developer fixtures.

## Live ranking

- Persistent identity-based player rows.
- Adjustable visible ranking count: `Auto` or fixed 1-16 positions.
- Default ranking rows come from league configuration.
- MLFeed buffers up to 16 eligible racers so top-N cutoff changes can animate cleanly.
- Team-color racing accents.
- Respawn indicator.
- Spectated-player indicator placeholder/simulation.
- Animated position changes.
- Position-loss animation enlarges the affected row, moves it downward, then returns it to normal size.

## Records

- Overall WR widget.
- Division WR widget whose division colors/aliases come from league configuration.
- Manual/simulation values currently; backend record source is still to be wired.

## Layout / operator controls

- Setup Mode unlocks broadcast widgets for drag/resize.
- Live Mode locks widgets against accidental interaction.
- Layout positions/sizes persist between sessions.
- Approved 1920x1080 defaults can be restored from the test controls.
- Configurable hotkeys currently cover master overlay, chat, Setup/Live, banner, ranking and WR panel.

## Local chat control

PROD uses Trackmania's local `OverlayHideChat` UI state. It captures the original value before hiding chat and restores that original value when chat is re-enabled or PROD unloads. It does not mute the room or change server chat permissions.

## Theme / asset overrides

PROD creates a user-editable plugin-storage `Overlay/` directory. League presentation assets are namespaced by league ID so sibling league configurations can coexist.

The current MLE implementation uses:

- `Overlay/themes/MLE/theme.json` for validated team-color overrides.
- `Overlay/teams/MLE/<Team>.png` for franchise/team logo overrides.
- `Overlay/branding/MLE/MLETM.png` for the MLE league logo override.
- Missing/invalid overrides fall back to the packaged league configuration and bundled assets.
- The test panel exposes `Open Overlay folder` and `Reload theme/assets` controls.

Bundled MLE assets remain under:

```text
assets/
├── branding/MLE/
└── teams/MLE/
```

Their filenames are referenced by the canonical league configuration rather than repeated as a source-code table.

## Live MLFeed mode

When the optional dependencies are installed and a supported playground is active, PROD can source:

- Current Trackmania map name.
- Team round wins from MLFeed team data.
- Eligible team racers from `SortedPlayers_Race_Respawns`.
- Live race ordering.
- Player names / stable WebServices identity where available.
- Team side from Trackmania `TeamNum`.
- Respawn presence from `NbRespawnsRequested`.
- Same-checkpoint time gaps when available.

Until the active league adapter resolves franchise/team sides automatically, `Team A = Trackmania Blue` manually maps Team A to Trackmania Blue or Red. Map-series score, match metadata, and WR values still include manual/simulation state where live sources are not yet wired.

## Structure

- `data/leagues/MLE/` — generated packaged copy of the current canonical MLE league configuration.
- `src/Main.as` — lifecycle, interface render, operator menu and hotkeys.
- `src/Core/LeagueConfig.as` — packaged league-config loader and division/branding helpers.
- `src/Core/ProdState.as` — shared runtime initialization and league-default validation.
- `src/Core/TeamTheme.as` — team-theme materialization from league configuration.
- `src/Core/OverlayTheme.as` — external theme/logo override loader and generated default override template.
- `src/Core/LayoutState.as` — persistent Setup/Live widget layout.
- `src/Core/MatchState.as` — current/manual match presentation state.
- `src/Core/LiveRankingState.as` — identity-preserving ranking and animation state.
- `src/Core/RecordsState.as` — WR state.
- `src/Core/LiveDataSource.as` — optional MLFeed race adapter.
- `src/Core/ChatVisibility.as` — safe local chat visibility control.
- `src/Core/ProdHotkeys.as` — broadcast hotkey actions.
- `src/Access/ProdWhitelist.as` — authorization boundary for advanced stats.
- `src/UI/ProdOverlay.as` — state/render coordinator.
- `src/UI/MatchBanner.as` — top broadcast scoreboard/banner.
- `src/UI/LiveRanking.as` — ranking widget.
- `src/UI/RecordsPanel.as` — WR widget.
- `src/UI/TestControls.as` — Openplanet-only simulation/live controls.
- `src/UI/Settings.as` — persistent settings.

Advanced statistics remain fail-closed until the whitelist check explicitly grants access.
