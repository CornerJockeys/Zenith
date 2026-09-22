# Community Eligibility Card Assets

Place reusable eligibility-card graphics here. Keep source assets modular rather than committing one pre-rendered image per player.

League-specific presentation assets are namespaced beneath their asset family so multiple leagues can coexist without filename collisions:

- `teams/<LEAGUE_ID>/<team>/frame.*` — optional team-specific eligibility-card frame/background treatment.
- `teams/<LEAGUE_ID>/<team>/logo.png` — team logo used on the card.
- `divisions/<LEAGUE_ID>/` — optional division stamps.
- `seasons/<LEAGUE_ID>/` — optional season-of-entry stamps.
- `staff/<LEAGUE_ID>/` — optional league-defined staff stamps.
- `branding/<LEAGUE_ID>/` — optional league/community marks used by renderers.

Canonical league-owned team logos live under `config/leagues/<LEAGUE_ID>/assets/teams/`. `scripts/sync-league-config.mjs` may generate namespaced consumer copies from that canonical source after the relevant presentation module is commissioned. Generated copies should not be edited independently.

There is intentionally no rarity or tier asset family for the current eligibility-card implementation. Those belong to a later collectible/career player-card system.

Do not store font files here unless their redistribution license explicitly permits it. Renderers should document required fonts separately.
