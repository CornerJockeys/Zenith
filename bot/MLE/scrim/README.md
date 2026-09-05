# MLE Scrim Bot

This directory is the active MLE scrim-bot workspace for TM League Setup.

The implementation is intentionally being built independently from the archived historical scrim bot under `reference/legacy-scrim-bot/`. The archived bot may be used to document required behavior, edge cases, and design mistakes, but production source should not be copied from it.

## Repository boundary

`bot/<LEAGUE_ID>/<BOT_TYPE>/` is the deployment boundary for league-specific bot instances. This workspace therefore owns the MLE scrim bot, while another league can have its own sibling workspace such as `bot/XYZ/scrim/` without sharing deployment identity or credentials.

Reusable behavior should still be designed around neutral contracts so league-specific rules enter through league configuration or adapters instead of becoming hidden MLE assumptions in queue, player, rating, eligibility, replay, or persistence logic.

Planned internal boundaries:

- `core/` — queue, match, player, eligibility, rating, and event behavior.
- `discord/` — Discord command and interaction transport.
- `persistence/` — database repositories and migrations.
- `integrations/` — provider-specific adapters used by this league implementation.
- `src/generated/` — generated MLE configuration artifacts. Do not edit these by hand.

The MLE implementation currently uses the `mle-sprocket` integration, but the bot's core behavior should not require Sprocket-specific data shapes outside that integration boundary.
