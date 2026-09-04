# TM League Scrim Bot - Design

## Overview

The scrim bot provides Discord-based Trackmania queueing, check-in, map selection, scheduled matches, moderation, replay/result links, Elo processing, and league-specific integration hooks.

The reusable bot is **not** defined by MLE's league names or Sprocket schema. MLE is the current configured league implementation and supplies its own divisions, branding/rules, and `mle-sprocket` external adapter.

## Architecture

### Core Components

1. **Discord command/event layer** (`discord.js`)
2. **Generic queue/scrim services**
3. **League configuration service** backed by generated config
4. **PostgreSQL/local Trackmania state**
5. **League integration boundary** for optional external league systems
6. **Replay/result submission path**
7. **Elo/stat processing**

### Configuration Boundary

League-specific queue rules live under:

```text
config/leagues/<league>/
```

The selected league config defines values such as:

- division names and aliases
- queue order
- queue size
- maps per scrim
- Casual queue availability
- presentation/branding data used by other components

Generated bot config is consumed by `LeagueConfigService`. Generic queue and command code should not duplicate those values.

The current MLE config uses Academy, Champion, and Master divisions, four players per queue scrim, three maps per scrim, and an enabled Casual queue.

## Queue System

### Player Flow

```text
/queue join
  -> resolve player identity
  -> derive configured league/division
  -> join matching configured queue
  -> pop when configured queue size is reached
  -> create scrim and configured map set
  -> start check-in window
```

Players do not choose MLE-style divisions from a hardcoded list. Resolution produces a league value and `LeagueConfigService` determines whether it belongs to the active configuration.

### Check-In

- timeout comes from `QUEUE_CHECK_IN_TIMEOUT`
- every required scrim player must check in
- missing players receive dodge handling
- checked-in players can return to queue priority after a failed pop

Queue size is taken from league config; check-in logic must use scrim/player state rather than assuming four participants.

## Map Selection

Map selection uses player history and runtime tuning such as:

- `MAP_HISTORY_DAYS`
- `MIN_MAP_POOL_SIZE`

The number of maps selected for a scrim comes from `scrims.mapsPerScrim` in league configuration.

## Scheduled Matches

`/admin create-match` uses:

- configured league choices
- one Discord player option per configured queue slot
- generic scheduled-match state
- optional provider-specific linkage metadata

The current MLE adapter can additionally link scheduled matches to Sprocket fixtures/franchises/schedule groups. Those fields are MLE provider compatibility, not required generic match data.

## External League Integration

Generic services use the `LeagueIntegrationAdapter` contract rather than querying provider schemas directly.

Current adapter:

```text
src/integrations/mle/
  -> MLE/Sprocket player identity
  -> fixture/match linkage
  -> eligibility-point writes
  -> platform-account linking
  -> provider-specific roster compatibility
```

The adapter contract may expose optional capabilities in addition to its required identity/match operations. Platform-account linking is one such capability: `/link-tm` and `/admin link-tm` call `LeagueIntegrationService`, which delegates to `adapter.linkPlatformAccount` when the selected adapter supports it. The generic commands do not import the MLE/Sprocket link implementation directly.

`LEAGUE_INTEGRATION_MODE` controls failure behavior:

- `required` — provider failures abort operations that require linkage
- `optional` — provider failures allow standalone TM League state where supported
- `disabled` — no provider adapter is used

New leagues should add an adapter instead of adding provider SQL to `src/services/` or generic commands.

## Database Direction

The local database stores Trackmania queue/match state using generic string league values. Historical MLE-specific constraints are removed by `009_configurable_league_rules.sql`.

Provider compatibility columns may remain while MLE integration exists, but generic logic should access provider behavior through the integration layer.

## Replay And Result Submission

The current implementation generates a Google Apps Script result/replay URL using `APPSCRIPT_BASE_URL`. The parser/verifier is expected to complete verified match state downstream.

Apps Script is an implementation path, not part of the league-rule model; it can be replaced without changing queue configuration.

## Elo And Eligibility

Elo operates on completed scrims and local player IDs. Current MLE eligibility-point synchronization is implemented through the MLE integration adapter so generic Elo/scrim services do not write Sprocket tables directly.

Casual Elo behavior remains separately configurable for testing and should stay disabled in production unless policy changes.

## Discord Command Design

### Generic Player Surface

- `/queue`
- `/checkin`
- `/profile`
- `/player`
- `/link-tm` — delegates account linking to the configured integration when that capability exists

### Admin Surface

Generic league choices and scheduled player slots are derived from league configuration. `/admin link-tm` uses the same provider-neutral account-link capability as player `/link-tm`.

The current MLE implementation still provides Sprocket-specific roster, fixture, audit, and identity tooling under `/admin`. Those operations remain provider administration and can later move into dedicated provider command modules without changing generic queue rules.

## Runtime Configuration

Environment variables are reserved for runtime/deployment behavior, for example:

```env
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_CLIENT_ID=
DATABASE_URL=
DATABASE_SCHEMA=trackmania
QUEUE_CHECK_IN_TIMEOUT=300
MAP_HISTORY_DAYS=14
MIN_MAP_POOL_SIZE=10
LEAGUE_INTEGRATION_PROVIDER=mle-sprocket
LEAGUE_INTEGRATION_MODE=optional
TM_LEAGUE_API_BASE_URL=
APPSCRIPT_BASE_URL=
```

Do not reintroduce a `LEAGUES=Academy,Champion,Master` style runtime list. League/division definitions belong in league configuration.

## Design Rules

1. **Generic services do not know MLE division names.**
2. **Generic services do not issue Sprocket SQL.**
3. **Discord choices derived from league rules come from config.**
4. **Queue size and maps-per-scrim come from config.**
5. **External provider behavior lives behind `LeagueIntegrationAdapter`.**
6. **Generic account-link commands call the adapter capability rather than an MLE implementation.**
7. **MLE-specific source/data remains valid inside MLE config/integration boundaries.**
8. **Historical upstream/provenance files are preserved rather than scrubbed.**

## Current Remaining Compatibility Work

The reusable queue/scrim architecture and account-link command boundary are config/provider-driven. The major remaining cutover is live deployment migration of the generic backend Worker/consumer URL. MLE-specific provider administration can remain as an implementation surface or be split into dedicated provider modules later; it no longer defines the reusable queue rules.
