# TM League Ops Bot

Operations/staff Discord bot for replay submission handling, manual uploads, verification status, parser/reparse actions, admin commands, backend-facing workflows, league match room operations, and player registration.

This directory is intentionally separate from player-facing scrim queue logic. League-specific adapters and configuration belong behind the generic ops workflow rather than in the bot's product identity.

## Player registry

The first live OPS surface is the D1-backed player registry.

Public player actions remain Discord slash commands:

- `/player register self tmio:<link>` registers the invoking Discord user using the next TMID.
- `/player nickname self` refreshes the invoking player's Trackmania name from Trackmania.io and syncs their league-server Discord nickname.
- `/player show` looks up the invoking user.
- `/player show user:<Discord user>` looks up a selected Discord user.
- `/player show tmid:<TMID>` looks up a Zenith TMID such as `TM12`.

Restricted staff actions are not registered with Discord as slash commands. They use the `z.` message prefix instead:

- `z.register` opens guided registration with a server user picker or manual Discord ID fallback, TMID assignment choice, and Trackmania.io input.
- `z.unregister` opens a guided target picker for self, Discord user, or TMID.
- `z.nickname` opens a guided nickname-refresh target picker.
- `z.sync` refreshes the backend player record and repairs the registered-player role plus Trackmania nickname in one pass.
- `z.player` opens an internal player-record lookup.
- `z.tmid` opens TMID management; `z.tmid set-next <number>` remains available as direct syntax.
- `z.access` shows which Zenith categories and commands a staff member can currently use.
- `z.status` checks bot readiness, backend/player-registry reachability, Discord guild/channel/role availability, role hierarchy, and required bot permissions.
- `z.help` shows only restricted commands the invoking user can actually access.

Most restricted commands support both styles: run the bare command for dropdowns/user selectors/modals, or use the direct typed syntax shown by `z.help` when that is faster. Guided registration can select a user from the server where the command is invoked or accept a manual Discord ID for someone who is not in that server.

`z.help` uses a Discord select menu and groups commands into the standard Zenith categories: `LO`, `Admissions`, `Scrims`, `Dev`, and `Media`. Empty or inaccessible categories are not shown. Current player-management commands live under `Admissions`; TMID, access diagnostics, and status live under `Dev`. New restricted commands should be added to the same command registry with a category and access predicate so help automatically stays permission-aware.

For registration, the bot supplies Discord identity data to the backend. The backend parses the Trackmania.io profile link, extracts the Trackmania account ID, asks Trackmania.io for the current display name, assigns or validates the requested league TMID, and persists the record in D1. A specific TMID cannot replace any existing player's TMID, including inactive records. If a specific TMID is at or beyond the current sequence, the sequence advances past it; lower unused values can be backfilled without moving the sequence backward.

Successful new registrations and all unregistrations are written to the configured public registration log channel. New registrations ping the player when they are a member of the configured registration guild. The bot also adds the configured registered-player role and changes the member's league-server nickname to the Trackmania display name during registration. If the player is not in that guild, the database operation still succeeds and the public log falls back to the stored Discord name and ID with a note that no role or nickname change occurred.

`z.sync` does not create a new public registration announcement. It refreshes the existing record from Trackmania.io and then re-applies the Discord registration role/nickname state, making it the recovery command when the database and Discord drift apart.

Self-registration and self-nickname refresh remain public. Restricted player-management commands currently require membership in the configured staff guild plus one of the configured manager roles. Zenith currently authorizes the Admin and Dev Team roles from the staff server; permissions or roles in the public league server do not grant these operations.

Unregistering deactivates membership while preserving the permanent player record and TMID. The current backend checks the maximum TMID across all player records (including inactive), and explicit assignments refuse existing TMIDs. Staff can request a next value with `z.tmid set-next`, but the backend rejects values below the maximum existing TMID plus one. Do not recycle assigned identities.

The backend API URL, Discord destination, registered-player role, staff authorization guild, and player-management role IDs are configured in `config/leagues/Zenith/platform.json`.

The bot authenticates player-record writes with the dedicated `ZENITH_BOT_SERVICE_TOKEN`. That credential is intentionally separate from `TM_OPS_SESSION_ISSUER_TOKEN`; the Discord bot does not receive authority to mint OPS capability sessions.

Runtime environment:

- `DISCORD_TOKEN` - Discord bot login credential; store as a Codespaces/runtime secret or local environment variable.
- `ZENITH_BOT_SERVICE_TOKEN` - bot-to-backend credential; the same value must be available to the bot runtime and the `zenith-api` Worker.

The non-secret API base URL is read from `backend.apiBaseUrl` in `config/leagues/Zenith/platform.json`, so `ZENITH_API_BASE_URL` is not required at runtime.

Discord application and guild IDs are read from `config/leagues/Zenith/platform.json` during command deployment. `npm run deploy:commands` replaces the guild slash-command set with only the public command definitions.

The bot requires Discord permission to manage roles for registration role assignment and Manage Nicknames to sync player nicknames. Its highest role must remain above the members it needs to rename and above the registered-player role it manages.

The `z.` command system requires the Discord **Message Content Intent** because restricted commands are normal guild messages rather than interactions. Enable Message Content Intent for the Zenith application under Discord Developer Portal -> Bot -> Privileged Gateway Intents. The runtime also enables the `GuildMessages` and `MessageContent` gateway intents.

The backend deployment workflow synchronizes the repository Actions secret `ZENITH_BOT_SERVICE_TOKEN` into the Cloudflare `zenith-api` Worker without exposing the value in repository files.

Do not commit Discord tokens or service tokens.

## League match rooms

League match rooms use a plan/review/provision workflow. Planning is deterministic and side-effect free; provisioning is intentionally a separate later step so a plan can be inspected before any Nadeo Club write occurs.

Current lifecycle:

`planned -> reviewed -> provisioning -> ready -> active -> completed -> deactivated`

Exceptional states are `failed` and `fallback`.

The planner consumes neutral match descriptors containing league, stage, round, optional division, resolved teams, and map keys. Playoff rooms are not plannable until both participants are resolved. Duplicate match IDs, missing maps, and room names that exceed league policy fail review rather than reaching the provider.

Planned Discord surface:

- `/rooms plan` - generate room plans without provider writes.
- `/rooms review` - display plans, validation failures, and warnings for staff review.
- `/rooms provision` - later provider-backed action; must not bypass successful planning/review.

Provider authentication, Nadeo room creation, join-link polling, persistence, Discord audit logging, and fallback-room handling are deliberately not part of the first planner slice.

### Integration boundary (2026-11-29)

The above command inventory describes this standalone workspace, not the entire current Discord surface. The Worker /interactions owns match/schedule/replay and league interactions; the standalone scrim coordinator has separate PostgreSQL state. Audit actual command registration/deployment ownership before adding or replacing commands; share backend domain services and preserve permanent TMIDs. See [integration roadmap](../../../docs/client-integration-roadmap.md). No live bot deployment or command registration performed.

IC1 ownership warning: this legacy bulk guild registration targets the same configured application/guilds as the Worker. Do not run deploy:commands until ownership is reconciled; see [audit](../../../docs/discord-command-ownership.md) and IG-CLIENT-01a. Staff prefix functionality remains unchanged.
