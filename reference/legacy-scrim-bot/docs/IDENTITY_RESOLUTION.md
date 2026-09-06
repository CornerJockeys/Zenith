# Player identity resolution

The scrim bot resolves players by Discord ID.

Resolution order:

1. Ask the configured `LeagueIntegrationService` adapter to resolve the Discord ID when an external integration is enabled.
2. If the integration does not return a usable Trackmania player, query the TM League API by the same Discord ID.
3. Normalize the result into the bot's local `Player` shape before queue or scrim logic consumes it.

Discord usernames and display names are presentation metadata only. They must not be used to find or match player identity.

The reusable league-facing player name is `leagueName`. Provider-specific identifiers remain adapter data, and existing MLE data may also carry `mleName` as a compatibility field while legacy snapshots and card contracts are migrated.

The current MLE implementation uses the `mle-sprocket` adapter for Sprocket/MLEDB identity resolution. That provider is an MLE implementation detail rather than a requirement of the TM League scrim core.

The TM League API fallback uses the resolved Trackmania Account ID as Trackmania platform identity while preserving any provider linkage already stored in local player state.

Identity resolution remains isolated from replay parsing and verification. Provider-specific match, roster, eligibility, and account-link behavior crosses the generic league-integration boundary before reaching the MLE adapter.
