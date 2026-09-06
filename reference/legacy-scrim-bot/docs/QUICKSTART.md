# Quick Start

This guide gets the TM League scrim bot running in a test server. For the player/admin flow after startup, see [How the Bot Works](USING_THE_BOT.md).

## 1. Prerequisites

- Node.js 20+
- PostgreSQL 16+
- A Discord application with a bot user
- A deployed Google Apps Script web app if you are using the current replay-submission flow
- Any external league integration required by the selected league configuration

The current MLE implementation uses the `mle-sprocket` integration. When that integration is enabled, players need the corresponding MLE/Sprocket identity data. This is an MLE implementation requirement, not a TM League platform requirement.

## 2. Create Or Reuse A Discord Application

1. Open the Discord Developer Portal.
2. Create a new application or open the existing scrim-bot application.
3. Add a bot user and copy the bot token, application ID, and server ID.
4. Enable the privileged intents required by your server policy.

If you need the invite URL/permission setup, see [Discord Bot Invite Setup](BOT_INVITE_SETUP.md).

## 3. Configure Environment Variables

Copy the example file and fill in the required values:

```bash
cp .env.example .env
```

Core values include:

```env
DISCORD_BOT_TOKEN=...
DISCORD_GUILD_ID=...
DISCORD_CLIENT_ID=...
DATABASE_URL=postgresql://...
DATABASE_SCHEMA=trackmania
APPSCRIPT_BASE_URL=https://script.google.com/macros/s/.../exec
```

The bot's league/division names, queue size, maps per scrim, Casual availability, and related league rules do **not** come from a `LEAGUES` environment variable. They come from the selected league configuration under `config/leagues/<league>/` and the generated bot config.

For the current MLE configuration, `config/leagues/MLE/league.json` defines a four-player queue and three maps per scrim. Another league can use different supported values without editing queue or command code.

The Google Apps Script source for the replay submission flow lives in `parser/`. Deploy that folder as your Apps Script project, then set `APPSCRIPT_BASE_URL` to the deployed web app URL.

Optional external integration settings are documented in `.env.example`:

```env
LEAGUE_INTEGRATION_PROVIDER=mle-sprocket
LEAGUE_INTEGRATION_MODE=optional
```

Use `disabled` when a league does not need an external provider adapter.

## 4. Set Up The Database

For the repository's normal migration path, build the bot and run the migration command against your configured database:

```bash
npm install
npm run build
npm run db:migrate
```

For local development, the repository also includes the PGlite helper:

```bash
npm run db:local
```

The database preserves league values rather than enforcing MLE division names. League membership and queue eligibility are validated by generated league configuration in application code.

## 5. Install Dependencies And Deploy Commands

```bash
npm install
npm run deploy-commands
```

Current player-facing/admin command modules include:

- `/queue`
- `/checkin`
- `/profile`
- `/player`
- `/link-tm`
- `/admin`

`/player` reads from the TM League API and renders the configured league eligibility card. `/link-tm` is provider-neutral at the command/service boundary: it asks the configured `LeagueIntegrationAdapter` to link the platform account when that adapter exposes the capability. The current MLE adapter implements that capability through Sprocket/MLEDB; another league can implement its own account-link behavior or leave the capability unavailable.

## 6. Start The Bot

```bash
npm run dev
```

You should see the bot log in, connect to the database, and initialize queue event handlers using the generated league rules.

### Running On A Server With Docker

Slash-command deployment is a one-shot action, not part of starting the bot container. Use the same built image for command deployment and the running bot:

```bash
docker compose build bot
docker compose run --rm deploy-commands
docker compose up -d bot db
```

After changing slash commands or league configuration that affects registered command choices/options, rebuild the image and run `deploy-commands` again before replacing the running bot container.

## 7. First Smoke Test

Use these checks in Discord:

- `/queue status` — confirm all configured queues are visible.
- `/profile` — confirm the bot can resolve your local player record.
- `/player name:<name>` — confirm the TM League API/card path works.
- `/queue join` — confirm player resolution, league mapping, and queue placement work.
- `/link-tm` — when the configured adapter supports account linking, confirm the command delegates to that adapter successfully.

If `/queue join` fails, common causes are:

- the player cannot be resolved by the configured external integration or TM League fallback data
- the resolved league is not one of the configured queue divisions
- the player is currently banned from queueing
- a required external integration is unavailable

For MLE specifically, missing Sprocket/MLEDB identity data can also prevent provider-backed operations.

Once the smoke test passes, continue with [How the Bot Works](USING_THE_BOT.md).
