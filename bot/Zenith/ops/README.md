# TM League Ops Bot

Operations/staff Discord bot for replay submission handling, manual uploads, verification status, parser/reparse actions, admin commands, backend-facing workflows, league match room operations, and player registration.

This directory is intentionally separate from player-facing scrim queue logic. League-specific adapters and configuration belong behind the generic ops workflow rather than in the bot's product identity.

## Player registry

The first live OPS surface is the D1-backed player registry.

- `/player register self tmio:<link>` registers the invoking Discord user using the next TMID.
- `/player register other tmio:<link> tmid_assignment:Next TMID user:<Discord user>` registers another Discord user with the next sequence value.
- `/player register other tmio:<link> tmid_assignment:Specific TMID tmid_number:<number> user:<Discord user>` lets authorized staff assign a specific available TMID.
- Manual staff entry can use `discord_id:<id> discord_name:<name>` instead of selecting a Discord user.
- `/player unregister self` removes the invoking user's registration and exposes no unrelated user/TMID fields.
- `/player unregister other user:<Discord user>` removes another player's registration.
- `/player unregister other tmid:<TMID>` removes another player by Zenith TMID.
- `/player nickname self` refreshes the invoking player's current Trackmania name from Trackmania.io and syncs their league-server Discord nickname to it.
- `/player nickname other user:<Discord user>` refreshes and syncs another registered player's nickname.
- `/player nickname other tmid:<TMID>` does the same by Zenith TMID.
- `/player tmid set-next number:<number>` sets the next TMID number that will be assigned.
- `/player show` looks up the invoking user.
- `/player show user:<Discord user>` looks up a selected Discord user.
- `/player show tmid:<TMID>` looks up a Zenith TMID such as `TM12`.

Registration and unregistration are split into `self` and `other` subcommands so Discord only shows fields relevant to the selected path. The `other` path never falls back to the invoking Discord user.

For registration, the bot supplies Discord identity data to the backend. The backend parses the Trackmania.io profile link, extracts the Trackmania account ID, asks Trackmania.io for the current display name, assigns or validates the requested league TMID, and persists the record in D1. A specific TMID cannot replace an active player's TMID. If a specific TMID is at or beyond the current sequence, the sequence advances past it; lower unused values can be backfilled without moving the sequence backward.

Successful new registrations and all unregistrations are written to the configured public registration log channel. New registrations ping the player when they are a member of the configured registration guild. The bot also adds the configured registered-player role and changes the member's league-server nickname to the Trackmania display name during registration. If the player is not in that guild, the database operation still succeeds and the public log falls back to the stored Discord name and ID with a note that no role or nickname change occurred.

The nickname sync command re-queries Trackmania.io first, refreshes the stored Trackmania display name, and then applies that name as the member's nickname in the league server. A player may sync their own nickname. Updating another player's nickname requires the same staff-server Admin or Dev Team authorization used for other player-management commands. Discord nicknames are limited to 32 characters, so longer Trackmania names are shortened for Discord only.

Self-registration remains available to players. Registering another player, unregistering either self or another player, and changing the TMID sequence require membership in the configured staff guild plus one of the configured manager roles. Zenith currently authorizes the Admin and Dev Team roles from the staff server; permissions or roles in the public league server do not grant these operations.

When the highest currently assigned TMID is unregistered, the sequence safely rewinds so that tail TMIDs can be reused. Staff can also explicitly set the next value with `/player tmid set-next`; the backend refuses values that would collide with an active TMID. This allows test registrations to be cleaned up and the production sequence to be reset, for example back to `TM1` when no player records remain.

The backend API URL, Discord destination, registered-player role, staff authorization guild, and player-management role IDs are configured in `config/leagues/Zenith/platform.json`.

The bot authenticates player-record writes with the dedicated `ZENITH_BOT_SERVICE_TOKEN`. That credential is intentionally separate from `TM_OPS_SESSION_ISSUER_TOKEN`; the Discord bot does not receive authority to mint OPS capability sessions.

Runtime environment:

- `DISCORD_TOKEN` - Discord bot login credential; store as a Codespaces/runtime secret.
- `ZENITH_BOT_SERVICE_TOKEN` - bot-to-backend credential; the same value must be available to the bot runtime and the `zenith-api` Worker.

The non-secret API base URL is read from `backend.apiBaseUrl` in `config/leagues/Zenith/platform.json`, so `ZENITH_API_BASE_URL` is not required at runtime.

Discord application and guild IDs are read from `config/leagues/Zenith/platform.json` during command deployment. `npm run deploy:commands` deploys the command set to every configured guild ID, so `DISCORD_APPLICATION_ID` and `DISCORD_GUILD_ID` environment variables are not required.

The bot requires Discord permission to manage roles for registration role assignment and Manage Nicknames to sync player nicknames. Its highest role must also remain above the members it needs to rename and above the registered-player role it manages.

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
