# TM League Ops Bot

Operations/staff Discord bot for replay submission handling, manual uploads, verification status, parser/reparse actions, admin commands, backend-facing workflows, league match room operations, and player registration.

This directory is intentionally separate from player-facing scrim queue logic. League-specific adapters and configuration belong behind the generic ops workflow rather than in the bot's product identity.

## Player registry

The first live OPS surface is the D1-backed player registry.

- `/player register who:Myself tmio:<link>` registers the invoking Discord user.
- `/player register who:Someone else tmio:<link> user:<Discord user>` registers another Discord user.
- `/player register who:Someone else tmio:<link> discord_id:<id> discord_name:<name>` supports manual staff entry when a user cannot be selected directly.
- `/player unregister who:Myself` removes the invoking user's registration.
- `/player unregister who:Someone else user:<Discord user>` removes another player's registration.
- `/player unregister who:Someone else tmid:<TMID>` removes another player by Zenith TMID.
- `/player show` looks up the invoking user.
- `/player show user:<Discord user>` looks up a selected Discord user.
- `/player show tmid:<TMID>` looks up a Zenith TMID such as `TM12`.

Registration now requires an explicit `who` choice before any write occurs. Choosing **Someone else** never falls back to the invoking Discord user; a target Discord user or a complete manual Discord identity must be supplied.

For registration, the bot supplies Discord identity data to the backend. The backend parses the Trackmania.io profile link, extracts the Trackmania account ID, asks Trackmania.io for the current display name, assigns the next league TMID, and persists the record in D1. The Discord bot never accepts a manually entered Trackmania account ID or Trackmania name.

Unregistering removes the active player record but does not rewind the TMID sequence. A removed TMID is retired and is not reassigned to a later player.

Registering or unregistering another person currently requires Discord `Manage Server` or `Administrator`. This is a temporary bootstrap guard until Zenith staff permissions are stored in the backend.

The bot authenticates player-record writes with the dedicated `ZENITH_BOT_SERVICE_TOKEN`. That credential is intentionally separate from `TM_OPS_SESSION_ISSUER_TOKEN`; the Discord bot does not receive authority to mint OPS capability sessions.

Runtime environment:

- `DISCORD_TOKEN` - Discord bot login credential; store as a Codespaces/runtime secret.
- `ZENITH_API_BASE_URL` - non-secret Zenith API URL.
- `ZENITH_BOT_SERVICE_TOKEN` - bot-to-backend credential; the same value must be available to the bot runtime and the `zenith-api` Worker.

Discord application and guild IDs are read from `config/leagues/Zenith/platform.json` during command deployment. `npm run deploy:commands` deploys the command set to every configured guild ID, so `DISCORD_APPLICATION_ID` and `DISCORD_GUILD_ID` environment variables are not required.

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
