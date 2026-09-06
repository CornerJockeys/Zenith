# Database Schema Flexibility

The scrim bot keeps league identity/rules in application configuration instead of encoding one league's division names into the reusable database layer.

## Core Schema Expectations

The bot's native schema includes tables for:

- `players`
- `queue_bans`
- `scrims`
- `scrim_players`
- `scrim_maps`
- `scrim_results`
- `maps`
- `map_play_history`
- Elo/stat and event tables added by migrations

A player record includes a string `league` value. The database stores that configured value; application code validates whether it belongs to the currently generated league configuration.

Migration `009_configurable_league_rules.sql` removes historical Academy/Champion/Master database constraints and keeps only generic invariants such as positive final positions.

## Native Player Shape

At minimum, generic player logic relies on a local identity similar to:

```sql
players (
  id INTEGER PRIMARY KEY,
  discord_id VARCHAR,
  discord_username VARCHAR,
  league VARCHAR,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
)
```

Additional provider-link fields may exist for compatibility with the selected external integration. The current MLE implementation retains Sprocket/MLEDB identifiers such as `sprocket_player_id`; those are provider compatibility fields, not required identity names for every league.

## League Validation

Configured league/division names live under `config/leagues/<league>/` and are synchronized into generated runtime config.

Do **not** add database checks such as:

```sql
CHECK (league IN ('Academy', 'Champion', 'Master'))
```

unless you are deliberately building an MLE-only database outside the reusable platform. In TM League Setup, the application validates configured league values so another league can use its own divisions without a schema rewrite.

## External League Integrations

The bot can operate with an external league-data provider through the `LeagueIntegrationAdapter` boundary.

The current MLE adapter uses Sprocket/MLEDB and therefore queries/writes MLE-specific provider tables. Those queries belong under `src/integrations/mle/`; generic queue/player services should consume provider-neutral integration results.

A different league can:

1. disable external integration and use standalone TM League/local data where supported, or
2. implement another `LeagueIntegrationAdapter` that maps its existing data source into the generic player/match contracts.

## Adapting An Existing Database

If an external system uses different column/table names, prefer an adapter over teaching generic services about the external schema.

For example, an adapter can resolve a provider record into the generic profile contract:

```typescript
interface LeagueIntegrationPlayerProfile {
  provider: string;
  providerPlayerId: number | null;
  providerMemberId: number | null;
  discordId: string;
  league: League;
  platformAccountIds: string[];
}
```

The adapter is responsible for translating the provider's rank/division terminology into one of the divisions present in the selected league configuration.

## Database Views

Views remain useful when an external system can cheaply expose the generic shape, but they are no longer the only recommended strategy. Use a view when it reduces complexity; use an integration adapter when provider behavior includes more than simple column renaming.

Example:

```sql
CREATE VIEW external_player_projection AS
SELECT
  user_id AS id,
  discord_user_id AS discord_id,
  display_name AS discord_username,
  division_name AS league
FROM external_users;
```

The resulting `league` value must still map to the selected league configuration.

## Testing A New League/Data Adapter

Verify at least:

1. a Discord ID resolves to one unambiguous player
2. the provider division maps to a configured league/division
3. platform-account lookup returns the same player identity where supported
4. queue creation works without provider-specific SQL leaking into generic services
5. scheduled-match linkage behaves correctly for that adapter or cleanly returns no external linkage when disabled
6. database migrations run without assuming MLE division names

Useful generic checks include:

```sql
SELECT DISTINCT league FROM players;
SELECT discord_id, discord_username, league FROM players LIMIT 10;
```

Compare those values with `config/leagues/<league>/divisions.json` rather than a hardcoded Academy/Champion/Master list.

## Migration Strategy

For an existing league database:

1. keep the external schema intact
2. add a provider adapter or projection layer
3. run TM League's native schema/migrations for local bot state
4. validate identity and match linkage in optional mode
5. switch to required integration mode only when provider linkage is reliable

This lets league-specific persistence coexist with reusable Trackmania queue/match state without turning the generic schema into a copy of the external provider.
