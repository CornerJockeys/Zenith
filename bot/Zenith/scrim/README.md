# MLE Scrim Bot

This directory is the active MLE scrim-bot workspace for TM League Setup.

The implementation is intentionally being built independently from the archived historical scrim bot under `reference/legacy-scrim-bot/`. The archived bot may be used to document required behavior, edge cases, and design mistakes, but production source should not be copied from it.

## Repository boundary

`bot/<LEAGUE_ID>/<BOT_TYPE>/` is the deployment boundary for league-specific bot instances. This workspace therefore owns the MLE scrim bot, while another league can have its own sibling workspace such as `bot/XYZ/scrim/` without sharing deployment identity or credentials.

Reusable behavior should still be designed around neutral contracts so league-specific rules enter through league configuration or adapters instead of becoming hidden MLE assumptions in queue, player, rating, eligibility, replay, or persistence logic.

Internal boundaries:

- `src/core/` — queue, scrim, eligibility, rating, map-selection, match-plan, room-provisioning, player-profile, and domain contracts. No Discord, SQL, or provider-specific logic.
- `src/discord/` — Discord command and interaction transport.
- `src/community-card/` — renderer/runtime types conforming to the shared neutral eligibility-card contract.
- `src/persistence/` — database repositories and migrations.
- `src/integrations/` — provider- and MLE-specific adapters used by this league implementation.
- `src/generated/` — generated MLE configuration artifacts. Do not edit these by hand.
- `scripts/` — deployment/development utilities such as migrations and Nadeo auth/room lifecycle probes.

The MLE implementation currently uses the `mle-sprocket` integration, but the bot's core behavior should not require Sprocket-specific data shapes outside that integration boundary.

## Database

The bot uses PostgreSQL through `DATABASE_URL`. The checked-in `compose.yaml` provides a local PostgreSQL 16 instance on `127.0.0.1:55432` that matches `.env.example`.

```bash
npm install
npm run db:up
npm run db:migrate
```

Stop the local database with:

```bash
npm run db:down
```

The schema owns only bot-domain state:

- active/history queue entries;
- scrim sessions, participants, maps, and submissions;
- versioned side assignments for activated scrims;
- append-only eligibility point adjustments;
- versioned rating events and per-player rating deltas;
- persisted room-provisioning plans and provider identifiers;
- a transactional event outbox for later API/Discord notifications.

Canonical roster, salary, team, and player-profile data are deliberately **not** owned by this database. Those remain backend/integration concerns and are referenced by stable player IDs.

Queue formation is serialized inside PostgreSQL per league/queue using a transaction-scoped advisory lock. The selected queue rows, scrim session, participants, and queue consumption are therefore committed as one formation operation even if multiple bot processes receive joins at the same time.

## Match activation

A scrim becomes `active` only after every participant has checked in. PostgreSQL enforces that invariant during activation rather than relying only on Discord/application code.

The initial side-assignment policy is `slot-order-v1`: participants are ordered by their queue-assigned slot, the first half become Side A, and the second half become Side B. The policy version is stored with every assignment so a future Elo-aware or league-specific balancing policy can replace it without rewriting historical scrims.

Live map planning is sourced from `config/leagues/MLE/scrim-maps.json`, not `presentation.demoMaps`. The config owns logical map identity, active state, queue-to-variant mapping, Trackmania UIDs/names for each variant, and map-selection policy. AL currently resolves the Academy variant; CL, ML, and Casual resolve the standard variant.

The initial selection policy looks at the four participants' verified scrims from the previous 14 days, ranks active logical maps by combined play count, forms a candidate pool from the least-played 20% with a minimum pool size of 10, then randomly selects the configured three unique maps. Randomness is injected into the neutral core selector so the policy is deterministic under tests. A scrim does not activate if the configured pool cannot supply all `mapsPerScrim` maps.

Selected logical keys and their queue-specific UIDs/names are persisted in `scrim_maps` in the same activation transaction as side assignments. History is derived from verified scrims, so cancelled or unverified planned maps do not count as played.

## Nadeo room provisioning status

The Nadeo foundation has moved beyond the original read-only probe. The repository now has three separate pieces:

- a read-only Club probe for safe inspection;
- renewable player-context authentication that can bootstrap from a genuine player session and rotate refresh tokens;
- a safe room-lifecycle test that has proven create, readback, join/password handling, edit, and deactivate against a designated test Club.

Repository-level GitHub Actions currently rotate the stored player refresh token every six hours as a proving/bridging mechanism. Long-term production ownership should move into the long-running bot/backend so GitHub is not required in the live credential path.

The shared room-provisioning package remains behind neutral contracts. `ROOM_PROVISIONING_MODE` supports the architectural modes:

- `automatic` — create/configure a Nadeo-hosted room from the persisted scrim plan;
- `fallback` — claim a pre-created room whose queue and exact logical three-map preset match the scrim plan;
- `disabled` — do not provision a room.

Generic Club-room lifecycle writes are proven on the safe test path. They are not yet the final competitive-room implementation: Competition-management rooms, native whitelist behavior, Ready Manager, substitutions, and side enforcement still need beta-driven validation before competitive automation is considered complete.

Useful development commands include:

```bash
npm run nadeo:probe
npm run nadeo:bootstrap-core
npm run nadeo:bootstrap-auth
npm run nadeo:test-room
```

Real Ubisoft/Nadeo credentials and refresh tokens must remain outside tracked repository files and logs.

## Discord commands

The first command surface is intentionally small:

- `/queue join queue:<division|Casual>` — resolves the Discord user through the TM League API and joins the configured queue.
- `/queue leave queue:<division|Casual>` — leaves that queue.
- `/checkin` — finds the caller's current scrim and records their check-in without requiring a scrim ID.
- `/player name:<league player>` — autocomplete-searches the TM League API and renders the player's eligibility card as a PNG.

`/player` uses the neutral shared card contract. The MLE adapter maps salary into the optional primary metric, franchise staff into the optional staff badge, and scrim points into generic eligibility points. The renderer attempts to use the linked player's Discord guild/global avatar; if no custom avatar can be resolved, it renders a stylized Trackmania-driver fallback instead of failing the command.

Competitive queue joins are checked against the player's current division when the API supplies one. Casual remains available through the configured Casual queue.

The same Discord application can serve multiple guilds/servers at the same time. Put every target guild ID in the comma-separated `DISCORD_GUILD_IDS` environment variable, invite the bot application to each guild, then deploy the guild commands once:

```env
DISCORD_GUILD_IDS=123456789012345678,987654321098765432
```

```bash
npm run commands:deploy
```

Single-guild deployments may still use `DISCORD_GUILD_ID` as a backwards-compatible fallback. Command deployment requires `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, and at least one configured guild ID. The running bot itself does not need a separate process per guild; one connected process receives interactions from every guild where that Discord application is installed.

Run the bot locally with:

```bash
npm run dev
```

## Check-in expiry

`CHECKIN_TIMEOUT_MINUTES` controls how long a newly formed scrim may remain in `checkin`. The local example defaults to 10 minutes. This is deployment behavior rather than an MLE eligibility/scoring rule and can be changed without editing league configuration.

The bot checks for stale sessions on startup and once per minute. Cancellation is compare-and-set at the database layer, so only one bot process can win an expiry cancellation and publish its audit event.

Cancelled sessions are retained in the database with their checked-in and missing player IDs represented in the `scrim.checkin_expired` outbox event. Players are not silently requeued; a future replacement/no-show workflow can make that policy explicit.

## Development

```bash
npm install
npm run db:migrate
npm run build
npm test
```

From the repository root, generated league artifacts can also be checked with:

```bash
node scripts/sync-league-config.mjs --league MLE --check
```

GitHub Actions runs the same migrations and test suite against PostgreSQL 16. The current tests cover generated eligibility policy, queue lifecycle behavior, concurrent Postgres formation, Postgres-backed check-ins/expiry, side and map-plan persistence, map selection, fallback-room matching, Nadeo Live Services request construction, slash-command definitions, neutral Discord-to-player identity resolution through the TM League API, and PNG eligibility-card rendering.
