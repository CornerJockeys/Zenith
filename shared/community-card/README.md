# TM League Community Eligibility Card

Shared specification and assets for the TM League Community eligibility-card system.

This directory is intentionally outside `com-plugin/` and `bot/` so Openplanet and Discord consumers can use the same neutral data contract and visual definitions. League-specific labels, frames, logos, staff roles, metrics, and eligibility rules are supplied by configuration/adapters rather than embedded in the shared renderer identity.

## Current scope

The current card is an **eligibility card** used for player lookup/status display, especially a league-scoped Discord `/player` command. It is not yet the long-term collectible/career player-card system.

## Shared contract

`player-card.schema.json` defines the reusable payload. The shared fields use neutral identity and eligibility names such as `leagueName`, `eligibilityPoints`, and `eligibilityPointsRequired`.

League-specific concepts are mapped at the adapter boundary. For example, the current MLE implementation may map:

- MLE name -> `leagueName`;
- scrim points -> `eligibilityPoints`;
- salary -> `primaryMetric` with label `SALARY`;
- franchise staff -> `staffBadge`;
- MLE season/division/team assets -> the neutral asset keys.

The shared renderer should not consume MLE compatibility fields directly.

## Consumers

- `com-plugin/` — future in-game Community eligibility/profile views.
- `bot/<LEAGUE_ID>/scrim/` — league-scoped Discord `/player` eligibility-card generation and eligibility-point integration.

## Ownership

- The league scrim bot owns scrim/eligibility point updates when that league uses scrims for eligibility.
- The backend/profile layer owns canonical player identity, roster/status data, team affiliation, and league-defined profile metrics.
- League adapters normalize those values into the shared card contract.
- Renderers consume normalized card data; they do not recalculate league stats or rules.

## Visual direction

Eligibility-card frames are league/team specific. The player's league implementation selects the frame/treatment used by the renderer.

The current eligibility card has no rarity system and no medal/card-tier system. Those concepts belong to the future collectible/career card system and should not leak into this renderer yet.

The modular layout supports a team frame/background, optional portrait, team logo, optional division/season/staff badges, optional primary-metric block, player identity/status table, and eligibility-points block.
