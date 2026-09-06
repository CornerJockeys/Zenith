# TM League Community Eligibility Card

Shared specification and assets for the TM League Community eligibility-card system.

This directory is intentionally outside `com-plugin/` and `bot/` so Openplanet and Discord consumers can use the same data contract and visual definitions. League-specific labels, frames, logos, and eligibility rules should be supplied by configuration/data rather than by the shared renderer identity.

## Current scope

The current card is an **eligibility card** used for player lookup/status display, especially the Discord `/player` command. It is not yet the long-term collectible/career player-card system.

## Consumers

- `com-plugin/` — future in-game Community eligibility/profile views.
- `bot/<LEAGUE_ID>/scrim/` — league-scoped Discord `/player` eligibility-card generation and scrim-point integration.

## Ownership

- The league scrim bot owns scrim-point updates.
- The backend/profile layer owns canonical player identity, roster/salary/status data, and team affiliation.
- Renderers consume normalized eligibility-card data; they do not recalculate league stats.

## Scrim points

Eligibility policy comes from league configuration. For the current MLE Trackmania implementation, a valid scrim awards **3 points** and eligibility requires **30 points**. Cards display the configured threshold format, currently `X/30`, and values above the threshold remain uncapped.

## Visual direction

Eligibility-card frames are team specific. The player's team selects the frame/treatment used by the renderer.

The current eligibility card has no rarity system and no medal/card-tier system. Those concepts belong to the future collectible/career card system and should not leak into this renderer yet.

The modular card is composed from team frame/background assets, team logo, division stamp, season stamp, optional franchise-staff stamp, salary block, player identity/status table, and scrim-points block.
