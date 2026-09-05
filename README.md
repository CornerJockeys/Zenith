# TM League Setup

TM League Setup is a modular Trackmania league-operations foundation covering player-facing plugins, production/broadcast tooling, Discord bots, backend services, replay/stat workflows, shared presentation assets, and league-specific configuration.

The repository is designed so reusable platform code can support multiple Trackmania leagues without embedding one league's identity into every component.

## Current implementation

The first active implementation is **Minor League Esports (MLE) Trackmania**. MLE-specific roster fields, branding, teams, divisions, rules, assets, and integrations remain intentionally namespaced as league data/configuration.

Generic application code should depend on that data through configuration, adapters, or API contracts rather than treating MLE as the product identity.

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
- `reference/` — retained upstream/reference material; not active production source.

The current MLE bot workspaces live under `bot/MLE/`. The former scrim-bot implementation is preserved under `reference/legacy-scrim-bot/` with its upstream provenance and license intact. It is reference material only; the active MLE scrim bot is being rebuilt independently under `bot/MLE/scrim/` from TM League Setup requirements, contracts, tests, and league configuration.

## League configuration

League-specific static configuration lives under:

```text
config/leagues/<LEAGUE_ID>/
```

The current implementation uses:

```text
config/leagues/MLE/
```

Generated/package-specific copies should be produced from canonical league configuration rather than edited independently. League-scoped bot artifacts are generated into the matching `bot/<LEAGUE_ID>/...` workspace.

## Naming boundary

Use **TM League** / **TM League Setup** for reusable software, services, plugins, bots, workflows, and documentation.

Generic player identity uses `leagueName`. The current MLE implementation may also carry `mleName` as a compatibility/data field while legacy snapshots, cards, and integrations migrate. Reusable runtime/UI code should consume `leagueName`; adapters may translate from or preserve `mleName` at MLE-specific boundaries.

Use **MLE** only where the value actually belongs to the MLE implementation—for example MLE branding/assets, MLE league rules, MLE integrations, compatibility fields such as `mleName`, and `config/leagues/MLE/`.

Temporary legacy infrastructure identifiers may still contain `mle` while deployed services are migrated. Those identifiers are compatibility details, not the application identity.

## Development direction

The long-term goal is a kitchen-sink foundation that another Trackmania league can adopt by supplying its own league configuration, integrations, presentation assets, and rule adapters while reusing the same core systems.
