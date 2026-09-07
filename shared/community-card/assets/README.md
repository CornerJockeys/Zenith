# Community Eligibility Card Assets

Place reusable eligibility-card graphics here. Keep source assets modular rather than committing one pre-rendered image per player.

League-specific presentation assets are namespaced beneath their asset family so multiple leagues can coexist without filename collisions. For MLE, use:

- `teams/MLE/<team>/frame.*` — optional team-specific eligibility-card frame/background treatment.
- `teams/MLE/<team>/logo.png` — franchise/team logo used on the card.
- `divisions/MLE/` — optional division stamps.
- `seasons/MLE/` — optional season-of-entry stamps.
- `staff/MLE/` — optional league-defined staff stamps.
- `branding/MLE/` — optional league/community marks used by renderers.

Canonical league-owned team logos live under `config/leagues/<LEAGUE_ID>/assets/teams/`. `scripts/sync-league-config.mjs` generates the namespaced `logo.png` copies here from that neutral canonical source. Community does not depend on PROD for team assets, and generated copies in this directory should not be edited independently.

Additional leagues should use sibling namespaces such as `teams/OTHERLEAGUE/`, `divisions/OTHERLEAGUE/`, and so on.

There is intentionally no rarity or tier asset family for the current eligibility-card implementation. Those belong to the later collectible/career player-card system.

Do not store font files here unless their redistribution license explicitly permits it. Renderers should document required fonts separately.
