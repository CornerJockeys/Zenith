# Command Reference

This page is the compact reference for the bot's current slash commands, statuses, and operational configuration.

## Permissions

- Player commands work for regular Discord members.
- `/admin` commands require the Discord `Manage Server` permission.

## Player Commands

| Command | What it does | Notes |
| --- | --- | --- |
| `/queue join` | Join the queue for your resolved league | League placement comes from player resolution plus league configuration. |
| `/queue leave` | Leave your current queue | Works on whichever configured queue you are in. |
| `/queue status` | Show queue counts | Queue keys come from league configuration. |
| `/queue list` | Show queued players | Displays current queue membership. |
| `/checkin` | Confirm readiness for a popped scrim | Only works during the check-in window. |
| `/profile [user]` | Show local player profile and stats | Leave `user` empty for your own profile. |
| `/player name:<name>` | Render a league eligibility card | Uses TM League API autocomplete/profile data. |
| `/link-tm platform:<platform> account-id:<id>` | Link a Trackmania platform account | Delegates to the configured league adapter when it supports account linking. The current MLE adapter implements this through Sprocket/MLEDB. |

## Admin Commands

The complete `/admin` group contains generic league operations plus current MLE provider administration. League choice lists are generated from league configuration.

| Command | What it does | Notes |
| --- | --- | --- |
| `/admin queue-reset league:<league>` | Clear one configured queue or all queues | Choices are generated from config plus `All`. |
| `/admin ban user:<user> duration:<minutes> reason:<text>` | Apply a manual queue ban | Duration is in minutes, up to one week. |
| `/admin unban user:<user>` | Remove active queue bans | Clears current active bans for that player. |
| `/admin stats user:<user>` | Show moderation/queue stats | Includes ban and dodge context. |
| `/admin dodges user:<user>` | Show dodge history | Useful for moderation review. |
| `/admin link-tm player:<user> platform:<platform> account-id:<id>` | Link a player's Trackmania platform account | Uses the same provider-neutral adapter capability as player `/link-tm`. Exactly one admin registration exists. |
| `/admin create-match league:<league> p1...pN` | Create a scheduled match | `N` is generated from configured queue size. Current MLE config uses four players. |
| `/admin calc-elo scrim_id:<uid>` | Force Elo processing | Scrim must be completed with winner data and not already processed. |
| `/admin elo player:<user> [league]` | Inspect Elo | Optional league choices come from config. |
| `/admin state summary [league]` | Summarize live/scheduled state | Configured leagues plus `All`. |
| `/admin state live [league]` | Show checking-in/active scrims | Configured leagues plus `All`. |
| `/admin state scheduled [league]` | Show scheduled matches | Configured leagues plus `All`. |
| `/admin cancel-scrim scrim_id:<uid>` | Cancel a queue scrim | Returns eligible players according to queue handling rules. |

The current MLE implementation also contains provider-specific admin operations for Sprocket-backed rosters, audits, fixture linkage, and identity backfill. Those commands are MLE integration tooling rather than requirements for other leagues. Account linking itself now crosses the generic `LeagueIntegrationAdapter` boundary; MLE's Sprocket implementation stays inside the MLE adapter.

## Status Meanings

### Scrim Status

| Status | Meaning |
| --- | --- |
| `checking_in` | The scrim exists and required players must confirm attendance. |
| `active` | All required players are checked in, or a scheduled match was activated directly. |
| `completed` | Result processing has completed far enough for downstream Elo/stat handling. |
| `cancelled` | The scrim was abandoned or cancelled. |

### Match Type

| Type | Meaning |
| --- | --- |
| `QUEUE` | Created from a configured league queue. |
| `CASUAL` | Created from the configured Casual queue/path when enabled. |
| `SCHEDULED` | Created directly by an admin. |

## Configuration Sources

League rules come from `config/leagues/<league>/` and generated bot config, not a hardcoded `LEAGUES` environment variable.

Important league-config values include:

| Setting | Source | Effect |
| --- | --- | --- |
| Queue divisions/order | `league.json` / `divisions.json` | Which competitive queues exist and how they are presented. |
| `scrims.queueSize` | `league.json` | Players required for a queue pop and scheduled-match command slots. |
| `scrims.mapsPerScrim` | `league.json` | Maps selected for each scrim. |
| `scrims.casualQueue` | `league.json` | Whether/how the Casual queue is exposed. |

Runtime environment values still control operational timing and services:

| Setting | Default | Effect |
| --- | --- | --- |
| `QUEUE_CHECK_IN_TIMEOUT` | `300` seconds | Check-in window after a queue pop. |
| `MAP_HISTORY_DAYS` | `14` days | Map-history lookback. |
| `MIN_MAP_POOL_SIZE` | `10` | Minimum least-played candidate pool. |
| `DODGE_BAN_1` | `300` seconds | First dodge penalty. |
| `DODGE_BAN_2` | `1800` seconds | Second dodge penalty. |
| `DODGE_BAN_3` | `7200` seconds | Third/later dodge penalty. |
| `LEAGUE_INTEGRATION_PROVIDER` | `mle-sprocket` | Current external league adapter. |
| `LEAGUE_INTEGRATION_MODE` | `optional` | `required`, `optional`, or `disabled`. |

## Queue-Pop Payload

When a queue pops, each player receives the scrim ID, resolved league/queue, configured player list, configured map list, check-in deadline, and current result-submission link.

For the current MLE configuration, that means four players and three maps. A different league configuration can change those values without editing the queue core.

## Troubleshooting

If a player cannot queue, check:

- whether the configured integration or fallback identity data can resolve them
- whether their resolved league maps to a configured queue
- whether they have an active ban
- whether a required external integration is healthy

If `/link-tm` is unavailable, the selected league adapter does not expose account linking or the integration is disabled. For MLE specifically, Sprocket/MLEDB identity/linkage can also be the cause.
