# IC1 Discord command ownership audit

Observed source at IB4 checkpoint 2282666. No remote Discord reads or writes performed.

| Surface | Registration owner/source | Current command surface |
|---|---|---|
| Worker | scripts/register-beta-commands.mjs; config/leagues/Zenith/platform.json discord.applicationId/guildIds; DISCORD_BOT_TOKEN | help, player, quarantine, team, schedule, replay, match; global launch |
| OPS | bot/Zenith/ops/scripts/deploy-commands.ts; same platform discord.applicationId/guildIds; DISCORD_TOKEN | player register self, nickname self, show; gateway staff z. prefix and ticket handlers |
| Scrim | bot/Zenith/scrim/scripts/deploy-commands.ts; loadBotEnvironment application/guild/token | queue, checkin, player eligibility card; PostgreSQL session lifecycle |

Worker and OPS guild scripts both bulk PUT their own full set to the SAME configured application/guild IDs. They can erase each other's commands. Scrim also bulk PUTs, but actual environment application/guild identity is unverified. All three define incompatible player roots. Gateway and HTTP interaction ownership for a shared application also needs verification; command names alone cannot route to different runtimes.

IC1 source direction: Worker owns official match discovery/status/check-in/NCP, and existing manual replay. OPS staff prefix and identity support and scrim queue lifecycle remain unchanged. No new match commands in either standalone gateway. Worker registration now refuses bulk replacement when unexpected existing guild command names/types are observed; this does not detect same-root schema conflict or protect against the legacy OPS/scrim deployers. Do not run ANY command registration script until operator verifies application IDs, guild IDs, active interaction transport, token ownership, current command inventory, and approves a single authoritative manifest per application/guild (or distinct applications). Preserve existing player/nickname/card functionality; no migration of user-facing command names adopted. IG-CLIENT-01a tracks resolution and safe dry-run/registration. No credentials requested or recorded.

IC2 source-only Worker adds pick-ban, pick-ban-act and room subcommands under match. No standalone commands added. Registration remains blocked under IG-CLIENT-01a.

IC3 source-only Worker adds ncp-withdraw-vote and opt-in result notices; registration/notification activation remains blocked pending commissioning and ownership review.

Channel assignments will be administered separately from application/command ownership. See [channel configuration](discord-channel-configuration.md). Admin channel control does not authorize command registration or change trusted guild IDs.

IC4 all three registration entry points are now offline inventory only: `node scripts/register-beta-commands.mjs --dry-run`, OPS `npm run deploy:commands -- --dry-run`, scrim `npm run discord:register -- --dry-run` from their package directories. No tokens, GET or PUT; non-dry-run fails. Worker inventory excludes match and replay from non-league guilds. Scrim scope must be independently verified. Restore a write-capable authoritative manifest only after IG-CLIENT-01a signoff; no implicit override.

ID1a: standalone scrim offline inventory adds /queue status (no new root), owner-only coordinator snapshot. Registration remains blocked; IG-CLIENT-01a unchanged. No live registration.

ID1c: /queue retry added to standalone scrim offline manifest; same root and ownership, no registration. Durable events not delivery; channel routing/consumer deferred to IE.

ID2a: standalone scrim offline manifest adds /queue room session:<id> (private participant context); no new root or registration. Existing ownership gate unchanged.


### ID2b.1 checkpoint (2026-11-30)

ID2a e1e9644 passed all eight CI workflows. Approved provisional Discord names: `/queue submit session file` and `/queue receipt receipt`; naming cleanup deferred to ID4. ID2b.1 adds explicit immutable scrim receipt source and username snapshot for new authenticated uploads (superseded security correction below), preserves historical source as unknown (no attribution backfill), and verifies stored body length/hash before archive acknowledgment. Existing receipt IDs, independent duplicate receipts, raw evidence and processing/source-acceptance rules remain unchanged. Recorder transport supplies authenticated source and actor; manual transport is not exposed until ID2b.2. Migration 0093 is source-only, not remotely applied. Regression coverage added; CI pending. IG-SCRIM-03a remains open for manual adapter, real export compatibility and live acceptance. No deployments, command registration, queue activation, provider provisioning or scoring authorization.


### ID2b.1 security and CI correction

Commit 69631fe passed 7/8 workflows; Match-Day Workflows failed in the recorder-auth fixture because migration 0093 was omitted and the R2 mock lacked get/arrayBuffer. Both fixture gaps corrected. User confirmed username for human-readable audit and no Discord ID copied into new scrim receipt/log provenance. Uncommissioned migration 0093 revised in place: nullable immutable submitting_username from the backend linked player's discord_name, no Discord ID receipt column; TMID remains authoritative and Discord identity checks remain in authentication. Snapshot is informational, not a retry key; missing names remain null, historical source remains unknown. Capability-event logger no longer prints Discord IDs. Existing match receipt provenance and capability token contracts are not changed; broader privacy audit remains outstanding. ID2b.2 still pending; no remote migration, deployment, queue activation or registration. CI pending.


### ID2b.2 checkpoint

ID2b.1 corrective commit 92963b2 passed all eight CI workflows. ID2b.2 implements provisional `/queue submit session file` and `/queue receipt receipt` under the standalone scrim bot, private replies and configured guild scope. Manual uploads use authenticated coordinator transport, exact current participant context before/after bounded bytes, existing immutable archive and backend username snapshot; no Discord ID copied into receipts. Discord CDN allowlist, HTTPS, no redirects, actual 5 MiB and attachment-size checks. A stable UUID derived from the interaction ID supports repeat handling of that interaction; a new invocation is separate evidence, not content deduplication. Receipt lookup derives session from owner-scoped receipt and reuses shared status, no raw object keys or other identities. Archive acknowledgment is not scoring, parsing, official result or credit. Existing testing Worker route lock is unchanged; synthetic handler tests exercise isolated D1/R2. No additional migration, registration, deployment, queue enablement, provisioning or source policy changes. Real exports, live latency, interrupted delivery and sandbox commissioning remain IG-SCRIM-03a/IF acceptance gaps. CI pending; next ID3 only after green CI.


### ID3 direction — player scrim history and future profile highlights (2026-11-30)

ID2b.2 commit 9361fd3 passed all eight CI workflows; source implementation validated, not commissioned. User requests recent personal scrim retrieval and future ability to save selected scrim performances to player cards, displaying only that player's score and best times, not the full scrim card. Keep private raw/derived R2 evidence, D1 participant/session/receipt indexes and authenticated backend retrieval; no direct R2 access or new raw evidence export. Distinguish receipt ownership (own uploads only) from session history (authenticated registered participation, even when another participant submitted evidence). Return one session per scrim, not per receipt; bounded recent-first history with explicit continuation, canonical session identity, status and authorized sanitized detail/card. Provisional UX proposal: /queue history, latest three sessions by default, older sessions available; final naming, page size, sorting timestamp and client parity to be settled in ID3/ID4/IE. No invented or prematurely official scores/times: distinguish pending, cancelled, reviewed, held, stale and authoritative results; keep source acceptance, economic and competitive credit gates unchanged. Future player-card highlights are player-selected references to their own authorized personal performance, not copies of raw evidence or full scrim cards; display personal score and per-map personal best times where supported, respect corrections/holds and distinguish observed/candidate from official; no manual statistic edits. Save/pin persistence, visibility, limit, removal and public display rules remain future design, not implemented or authorized for public release. No new schema or runtime changes in this documentation checkpoint; live acceptance remains open.
