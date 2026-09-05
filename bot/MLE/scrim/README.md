# TM League Bot

This directory is the active bot workspace for TM League Setup.

The implementation is intentionally being built independently from the archived historical scrim bot under `reference/legacy-scrim-bot/`. The archived bot may be used to document required behavior, edge cases, and design mistakes, but production source should not be copied from it.

## Architecture boundary

Reusable bot code belongs here. League-specific behavior must enter through league configuration or integration adapters such as an MLE integration rather than becoming assumptions in core queue, player, rating, eligibility, replay, or persistence services.

Planned top-level boundaries:

- `core/` — league-neutral queue, match, player, eligibility, rating, and event behavior.
- `discord/` — Discord command and interaction transport.
- `persistence/` — database repositories and migrations.
- `integrations/` — league/provider-specific adapters; MLE belongs under `integrations/mle/`.
- `generated/` — generated active-league configuration artifacts. Do not edit these by hand.

The first supported league is MLE, but MLE is a consumer/configuration of the platform rather than the identity of this bot.
