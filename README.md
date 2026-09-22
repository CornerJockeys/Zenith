# Zenith

Zenith is the production repository for the **Zenith Trackmania League**.

The project is built on the reusable TM League Setup foundation: player-facing Openplanet plugins, production and broadcast tooling, Discord bots, backend services, replay/stat workflows, shared presentation assets, and league-scoped configuration.

Reusable platform code should remain league-agnostic wherever practical. Zenith-specific identity, rules, teams, divisions, assets, and integrations belong at configuration or adapter boundaries rather than being hard-coded into shared systems.

## Major components

- `ops-plugin/` — player-facing Openplanet plugin and league runtime/leaderboard features.
- `prod-plugin/` — production, broadcast, recorder, operator, and access-gated tooling.
- `com-plugin/` — Community plugin workspace for identity, career, prestige, and social features.
- `bot/<LEAGUE_ID>/scrim/` — league-scoped Discord scrim queue and eligibility bot workspace.
- `bot/<LEAGUE_ID>/ops/` — league-scoped staff/operations Discord bot workspace.
- `backend/` — API and backend data/runtime services.
- `obs-overlay/` — browser-source broadcast presentation layer.
- `shared/` — reusable contracts and presentation assets shared across consumers.
- `config/leagues/` — canonical league-specific static configuration.
- `scripts/` — synchronization and development tooling.
- `reference/` — retained upstream/reference material that is not active production source.

## League configuration

League-specific static configuration belongs under:

```text
config/leagues/<LEAGUE_ID>/
```

Generated/package-specific copies should be produced from canonical league configuration rather than edited independently. League-scoped bot artifacts are generated into the matching `bot/<LEAGUE_ID>/...` workspace.

## Naming boundary

Use **Zenith** for the production league identity and Zenith-owned league configuration, branding, assets, rules, and integrations.

Use **TM League Setup** only where the name identifies reusable inherited framework concepts or tooling that remain intentionally league-agnostic.

Generic application code should use neutral fields such as `leagueId` and `leagueName` and obtain league-specific behavior through configuration, adapters, or API contracts.

## Migration rule

Legacy league-scoped names may remain temporarily only where removing them would break inherited production code before the corresponding Zenith configuration or adapter exists. Treat those names as migration debt: do not introduce new dependencies on them, and replace them at the league boundary rather than baking Zenith assumptions into reusable core code.
