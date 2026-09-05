# MLE Scrim Bot

This directory is the active MLE scrim-bot workspace for TM League Setup.

The implementation is intentionally being built independently from the archived historical scrim bot under `reference/legacy-scrim-bot/`. The archived bot may be used to document required behavior, edge cases, and design mistakes, but production source should not be copied from it.

## Repository boundary

`bot/<LEAGUE_ID>/<BOT_TYPE>/` is the deployment boundary for league-specific bot instances. This workspace therefore owns the MLE scrim bot, while another league can have its own sibling workspace such as `bot/XYZ/scrim/` without sharing deployment identity or credentials.

Reusable behavior should still be designed around neutral contracts so league-specific rules enter through league configuration or adapters instead of becoming hidden MLE assumptions in queue, player, rating, eligibility, replay, or persistence logic.

Internal boundaries:

- `src/core/` — queue, scrim, eligibility, rating, and domain contracts. No Discord, SQL, or provider-specific logic.
- `src/discord/` — Discord command and interaction transport.
- `src/persistence/` — database repositories and migrations.
- `src/integrations/` — provider-specific adapters used by this league implementation.
- `src/generated/` — generated MLE configuration artifacts. Do not edit these by hand.
- `scripts/` — deployment/development utilities such as the migration runner.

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

The initial schema owns only bot-domain state:

- active/history queue entries;
- scrim sessions, participants, maps, and submissions;
- append-only eligibility point adjustments;
- versioned rating events and per-player rating deltas;
- a transactional event outbox for later API/Discord notifications.

Canonical roster, salary, team, and player-profile data are deliberately **not** owned by this database. Those remain backend/integration concerns and are referenced by stable player IDs.

## Development

```bash
npm install
npm run build
npm test
```

The first policy test verifies the generated MLE eligibility rule: 3 points per valid scrim, 30 required, or 10 valid scrims from zero.
