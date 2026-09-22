# TM League Community Eligibility Card

Shared specification and assets for the TM League Community eligibility-card system.

This directory is intentionally outside `com-plugin/` and `bot/` so Openplanet and Discord consumers can use the same neutral data contract and visual definitions. League-specific labels, frames, logos, staff roles, metrics, and eligibility rules are supplied by configuration/adapters rather than embedded in the shared renderer identity.

## Current scope

The current card contract is an eligibility/profile display surface used by league-scoped consumers. It is not the long-term collectible/career player-card system.

## Shared contract

`player-card.schema.json` defines the reusable payload. Shared fields use neutral identity and eligibility names such as `leagueName`, `eligibilityPoints`, and `eligibilityPointsRequired`.

League implementations may map their own roster, eligibility, metric, staff, season, division, and team concepts into those neutral fields at an adapter boundary. The shared renderer should never require compatibility fields or vocabulary from a particular league.

## Consumers

- `com-plugin/` — future in-game Community eligibility/profile views.
- `bot/<LEAGUE_ID>/scrim/` — league-scoped Discord player/profile presentation when that module is enabled.

## Ownership

- A league scrim bot may own scrim/eligibility point updates when that league uses scrims for eligibility.
- The backend/profile layer owns canonical player identity, roster/status data, team affiliation, and league-defined profile metrics.
- League adapters normalize those values into the shared card contract.
- Renderers consume normalized card data; they do not recalculate league stats or rules.

## Visual direction

Eligibility-card frames and presentation treatments are league/team specific. The league implementation selects the frame/treatment used by the renderer.

The current eligibility card has no rarity system and no medal/card-tier system. Those concepts belong to a future collectible/career card system and should not leak into this renderer.

The modular layout supports a team frame/background, optional portrait, team logo, optional division/season/staff badges, optional primary-metric block, player identity/status table, and eligibility-points block.
