# Discord channel configuration — IE deliverable

User direction, 2026-11-29: rather than requesting channel IDs at the end, expose channel assignments in the administrative panel so the league administrator can wire them up directly. Implement during Integration E (Activity/admin), with inventory and compatibility preparation in IC4/ID, before IF commissioning. Not a change to permissions, guild identity, competitive rules or notification enablement.

## Existing source inventory (IC3 1a599e6)
- `backend/api/src/league-config.js`: `KNOWN_RUNTIME_SETTINGS` already includes `discord.channel.scheduling`, typed as a league-scoped Discord channel ID. `activity/src/admin.ts` renders runtime setting definitions and submits to existing admin settings API. Extend this foundation; do not create independent client-owned configuration.
- `backend/api/src/match-discord.js`: schedule proposals/decisions/overdue, match-day check-in, submission request/overdue, initial NCP notices, IC3 result/correction/withdrawal notifications currently share scheduling channel.
- `config/leagues/Zenith/platform.json`: player registration log, ticket open and transcript channels, ticket tags, replay dump channel configuration; inspect actual consumers in Worker and standalone OPS, including ticket staff-channel routes. Existing hard-coded/configured destinations require migration plan, not silent replacement.
- Standalone scrim bot: inspect actual queue/session lifecycle destinations, team/session-specific channels and any dynamic Discord resources during ID; do not assume all are static.
- Application/guild ownership conflict in [Discord command ownership audit](discord-command-ownership.md) is separate; no changing application IDs, signing keys, tokens, role authorization or server trust boundaries through channel controls.

## Proposed panel categories (not a final required channel count)
| Destination | Scope / existing consumer | Proposed routing |
|---|---|---|
| Scheduling | League; existing setting | Existing schedules, proposals, postponement and deadlines |
| Match-day/check-in | League; shared scheduling transport today | Independently assignable |
| Recording reminders | League; shared scheduling today | Independently assignable; request and overdue |
| Match results/corrections | League; shared scheduling today | Independently assignable; publication, holds, reaffirmation, replacement, withdrawal |
| NCP notices | League; shared scheduling today | Independently assignable; initial request/decision |
| Scrim queue/session notices | Confirm in ID | Independently configurable where static destination is needed; dynamic per-session channels remain scoped |
| Player registration log | Existing configured guild; OPS and Worker | Preserve existing visibility and role-sync separation |
| Ticket opening/parent | Existing ticket guild | Validate channel supports required private thread flow |
| Ticket transcripts | Existing configured restricted destination | Preserve confidentiality, validate access |
| Ticket staff routing | Per configured tag, staff guild | Separate destinations; no fallback to public channel |
| Replay dump | Existing configured restricted destination | Preserve archive/provenance and confidentiality; do not expose raw evidence publicly |

Inventory remaining notifications and channels in IC4/ID/IE, including staff/system alerts only if actual Discord transport is required. Staff inbox stays an independent backend workflow. Allow the same compatible channel for multiple categories. Final number of distinct channels is a league administrator choice constrained by guild, visibility and channel-type requirements, not the number of routing fields.

## Required behavior
- Extend the existing Admin → Discord area and League server Discord mappings, grouping channel destinations by guild and purpose alongside current role mappings; create a separate tab only if the existing organization cannot accommodate a usable layout. clear purpose, current effective destination, configuration source (existing/static/runtime), validation state and disabled/unconfigured state. Accept exact channel snowflake as string or authorized channel picker where supported; never convert to JS Number. Save explicitly; show per-field success/error.
- Backend is authoritative; allowlisted destination keys and admin-only writes, exact current identity/permission checks, confirmation and audit of old/new values without tokens, concurrency/revision protection. A channel assignment is not permission to enable automation.
- Validate format, allowed guild, type, relevant bot application membership and effective permissions (including private thread/attachment/transcript needs where applicable); restricted destinations must meet privacy requirements, not merely be writable. Fail closed on unknown or invalid destination; distinguish cleared/disabled from missing and existing legacy fallback. No fallback from staff/private to public.
- Existing runtime scheduling setting remains compatible. For current static destinations, inventory each caller and preserve existing effective route until explicit validated change or intentional disable, no silent migration, no remote channel creation. Explicit admin configuration overrides only intended destination. Define per-route compatibility and clear semantics during implementation.
- Worker, OPS and scrim bot consume shared backend-owned configuration with appropriate authenticated, narrow read scope; bounded caching/invalidation and runtime refresh where needed. Do not expose service credentials, private IDs to unprivileged clients, arbitrary webhook URLs or general environment editing. Do not use a stale cache to deliver sensitive content after a destination is removed or changed.
- Test action only after explicit admin confirmation, using neutral test content, exact selected verified guild/channel, safe no-mention policy and rate limits; report confirmed delivery vs uncertain/error. Keep new result notices disabled and require existing separate commissioning gate/cutoff. No automatic test sends on save.
- Outbox delivery rechecks current effective destination and scope before sending; record safe destination/message identity for delivery review where available. No automatic replay of skipped/uncertain messages when routing changes. Preserve original audit, current event revision and no duplicate notification service.

## Acceptance and handoff
- IC4: inventory Worker/OPS command and routing ownership, verify source definitions, note static dependencies. ID: inventory scrim notification and dynamic resource paths. IE: implement panel, server validation, compatible routing consumers, safe explicit test controls and audit. IF: exercise isolated guilds/bots/channels, wrong guild/type, missing permissions, private visibility, clearing/change during pending delivery, concurrent saves and stale cache, shared destination, duplicate/lost ack, mobile admin controls. Record results in IG-CLIENT-04a; no production posting or activation until separately authorized.
- Current state: requested and documented, not implemented beyond existing scheduling setting. No IDs needed from user now. IC3 commit 1a599e6 passed all eight workflows. IC4 remains next development batch.

User layout clarification: preserve the current admin navigation where possible. Existing Discord tab confirmed in `activity/src/admin.ts`; no additional top-level tab assumed.

IC4 source inventory: match/replay commands are league-only in desired Worker manifest; manual replay attachment provenance is signed interaction guild/channel, not a dump-channel routing requirement. Legacy replay dump is not required by current R2 intake. Keep inventory of remaining legacy consumers and do not create a new mandatory dump channel. Actual scrim destinations deferred to ID audit.


### IE2a — staged operational Discord destination configuration

IE1b.2b afda1f4 passed all eight CI workflows; predecessor 0725365 had seven passes and one cancellation superseded by green head. IE2a extends existing Admin → Discord with a staged editor for five actual Worker routes: scheduling, match-day/check-in, recording reminders, result/correction notices and NCP. All currently inherit existing discord.channel.scheduling. No automatic route change: migration 0095 creates append-only destination draft revisions, not a second active configuration store. Explicit inherit/disabled/assigned choices, confirmation, expected revision CAS, audit actor TMID/time and legacy baseline; assignment validates exact snowflake, configured league guild, ordinary guild text channel, current Worker bot application identity/membership and effective VIEW_CHANNEL/SEND_MESSAGES permissions including role/member overwrites. Draft validation is point-in-time, not delivery authority or proof of live guild membership of admin. Staff/private registration/ticket/transcript routes and standalone scrim dynamic routing remain unmodified pending ownership/privacy validation. No live Discord API requests executed by development, test sends, changes to legacy scheduling setting, notification activation or consumer changes. Current legacy setting remains visible/editable through existing API until next controlled migration; staged editor clearly labels no effect. IE2b will wire validated active routing through existing backend config with revalidation, disable/inherit semantics, no unsafe fallback, outbox delivery audit and explicit test control. IG-CLIENT-01a actual application ownership, IG-CLIENT-04a delivery/privacy and IF live acceptance remain open. No remote migrations, deployment, command registration or scoring changes. CI pending.
